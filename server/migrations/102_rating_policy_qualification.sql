-- Compatible readers precede activation. Existing ratings and advertised prizes
-- remain intact; new topics/events have conservative, explicit defaults.
ALTER TABLE categories ADD COLUMN rating_policy text NOT NULL DEFAULT 'global'
  CHECK (rating_policy IN ('inherit','learning','topic','global'));
ALTER TABLE categories ALTER COLUMN rating_policy SET DEFAULT 'learning';
ALTER TABLE categories ADD COLUMN rating_policy_version integer NOT NULL DEFAULT 1;
CREATE FUNCTION revise_category_rating_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF ROW(NEW.rating_policy,NEW.parent_id,NEW.is_active) IS DISTINCT FROM ROW(OLD.rating_policy,OLD.parent_id,OLD.is_active) THEN
    NEW.rating_policy_version=OLD.rating_policy_version+1;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER category_rating_policy_revision BEFORE UPDATE ON categories
FOR EACH ROW EXECUTE FUNCTION revise_category_rating_policy();

ALTER TABLE tournaments ADD COLUMN rating_source text NOT NULL DEFAULT 'global' CHECK(rating_source IN ('global','topic'));
ALTER TABLE tournaments ADD COLUMN rating_topic text;
-- Preserve the existing topic preference explicitly. Missing topic data now
-- fails closed rather than falling back to a different competition.
UPDATE tournaments SET rating_source='topic',rating_topic=category WHERE category IS NOT NULL;
ALTER TABLE tournaments ADD CONSTRAINT tournament_rating_topic CHECK(rating_source<>'topic' OR nullif(rating_topic,'') IS NOT NULL);
ALTER TABLE tournaments ADD COLUMN eligibility_mode text NOT NULL DEFAULT 'mmr_range' CHECK(eligibility_mode IN ('open','mmr_range','top_n'));
ALTER TABLE tournaments ADD COLUMN qualification_rules jsonb NOT NULL DEFAULT '{}';
ALTER TABLE tournaments ADD COLUMN qualification_version integer NOT NULL DEFAULT 1;
ALTER TABLE tournaments ADD COLUMN match_rating_mode text NOT NULL DEFAULT 'topic_policy' CHECK(match_rating_mode IN ('topic_policy','unrated'));
ALTER TABLE tournaments ADD COLUMN placement_reward_policy text NOT NULL DEFAULT 'legacy_mmr' CHECK(placement_reward_policy IN ('legacy_mmr','progression'));
ALTER TABLE tournaments ALTER COLUMN placement_reward_policy SET DEFAULT 'progression';
ALTER TABLE tournaments ADD COLUMN overtime_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE tournaments ALTER COLUMN overtime_enabled SET DEFAULT true;

CREATE TABLE tournament_qualification_snapshots (
  tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  version integer NOT NULL,
  scheduled_at timestamptz NOT NULL,
  captured_at timestamptz NOT NULL,
  database_snapshot text NOT NULL,
  rules jsonb NOT NULL,
  rating_source text NOT NULL,
  rating_topic text,
  candidate_count integer NOT NULL,
  finalized_at timestamptz,
  PRIMARY KEY(tournament_id,version)
);
CREATE TABLE tournament_qualifiers (
  tournament_id uuid NOT NULL,
  version integer NOT NULL,
  user_id uuid NOT NULL,
  rank integer NOT NULL,
  rating integer NOT NULL CHECK(rating BETWEEN 0 AND 10000),
  games integer NOT NULL,
  wins integer NOT NULL,
  distinct_opponents integer NOT NULL,
  last_played_at timestamptz NOT NULL,
  status text NOT NULL CHECK(status IN ('qualified','reserve','promoted','declined','expired')),
  checked_in_at timestamptz,
  PRIMARY KEY(tournament_id,version,user_id),
  UNIQUE(tournament_id,version,rank),
  FOREIGN KEY(tournament_id,version) REFERENCES tournament_qualification_snapshots(tournament_id,version) ON DELETE CASCADE
);
CREATE INDEX tournament_qualifier_reserves ON tournament_qualifiers(tournament_id,version,status,rank);
CREATE TABLE tournament_qualification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
  version integer NOT NULL,
  user_id uuid NOT NULL,
  event text NOT NULL,
  notification_id uuid,
  telegram_status text NOT NULL DEFAULT 'pending' CHECK(telegram_status IN ('pending','uncertain','sent','skipped')),
  telegram_attempts integer NOT NULL DEFAULT 0,
  telegram_next_attempt_at timestamptz NOT NULL DEFAULT now(),
  telegram_claim uuid,
  telegram_error text,
  delivered_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tournament_id,version,user_id,event)
);
-- Safe JSON numeric parsing: corrupt authoritative data is unavailable, never 1000.
CREATE FUNCTION competition_number(value jsonb) RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(value)='number' THEN (value#>>'{}')::numeric END
$$;
CREATE FUNCTION competition_account_eligible(player uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM users WHERE id=player AND disable_time='1970-01-01 00:00:00+00'
    AND coalesce(metadata->>'isBot','false')<>'true' AND coalesce(metadata->>'is_bot','false')<>'true')
    AND NOT EXISTS(SELECT 1 FROM user_bans WHERE user_id=player AND is_active
      AND (is_permanent OR expires_at IS NULL OR expires_at>now()))
$$;

CREATE FUNCTION protect_tournament_competition_policy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE changed boolean=false; r jsonb; n integer;
BEGIN
  IF TG_OP='UPDATE' THEN
    changed=ROW(NEW.rating_source,NEW.rating_topic,NEW.eligibility_mode,NEW.qualification_rules,NEW.match_rating_mode,NEW.overtime_enabled,NEW.placement_reward_policy)
      IS DISTINCT FROM ROW(OLD.rating_source,OLD.rating_topic,OLD.eligibility_mode,OLD.qualification_rules,OLD.match_rating_mode,OLD.overtime_enabled,OLD.placement_reward_policy);
    IF changed THEN
      IF OLD.status NOT IN ('upcoming','registration') OR EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=NEW.id)
        OR EXISTS(SELECT 1 FROM tournament_qualification_snapshots WHERE tournament_id=NEW.id) THEN
        RAISE EXCEPTION 'Published qualification and rating rules cannot change after a snapshot or accepted entry; create a new event version';
      END IF;
      NEW.qualification_version=OLD.qualification_version+1;
    END IF;
  END IF;
  IF NEW.placement_reward_policy='progression' AND EXISTS(SELECT 1 FROM jsonb_each(NEW.rewards) e WHERE competition_number(e.value->'mmr_bonus')>0) THEN
    RAISE EXCEPTION 'New tournament prizes cannot award skill MMR; choose competition points or cosmetics';
  END IF;
  IF NEW.eligibility_mode='top_n' THEN
    r=NEW.qualification_rules;
    IF jsonb_typeof(r)<>'object' OR nullif(r->>'seasonId','') IS NULL
      OR competition_number(r->'topN') IS NULL OR competition_number(r->'topN') NOT BETWEEN 2 AND NEW.bracket_size
      OR competition_number(r->'reserveCount') IS NULL OR competition_number(r->'reserveCount') NOT BETWEEN 0 AND 1000
      OR competition_number(r->'minGames') IS NULL OR competition_number(r->'minGames') NOT BETWEEN 1 AND 100000
      OR competition_number(r->'minOpponents') IS NULL OR competition_number(r->'minOpponents') NOT BETWEEN 1 AND 64
      OR competition_number(r->'activityDays') IS NULL OR competition_number(r->'activityDays') NOT BETWEEN 1 AND 365
      OR competition_number(r->'minParticipants') IS NULL OR competition_number(r->'minParticipants') NOT BETWEEN 2 AND competition_number(r->'topN')
      OR nullif(r->>'cutoffAt','') IS NULL OR nullif(r->>'checkInDeadline','') IS NULL THEN
      RAISE EXCEPTION 'Invalid qualification rules';
    END IF;
    IF (r->>'cutoffAt')::timestamptz >= (r->>'checkInDeadline')::timestamptz
      OR (r->>'checkInDeadline')::timestamptz>NEW.registration_end OR (r->>'checkInDeadline')::timestamptz>NEW.tournament_start THEN
      RAISE EXCEPTION 'Qualification cutoff must precede check-in, registration close and tournament start';
    END IF;
    NEW.bot_policy=coalesce(NEW.bot_policy,'{}')||'{"enabled":false,"fillOnStart":false,"replaceMissingBeforeMatch":false}'::jsonb;
    NEW.seeding_mode='mmr';
    IF TG_OP='UPDATE' AND NEW.status='in_progress' AND OLD.status IN ('upcoming','registration') THEN
      IF NOT EXISTS(SELECT 1 FROM tournament_qualification_snapshots WHERE tournament_id=NEW.id AND version=NEW.qualification_version AND finalized_at IS NOT NULL) THEN
        RAISE EXCEPTION 'Qualification check-in must finalize before starting';
      END IF;
      SELECT count(*) INTO n FROM tournament_participants p JOIN tournament_qualifiers q
        ON q.tournament_id=p.tournament_id AND q.user_id=p.user_id AND q.version=NEW.qualification_version
        WHERE p.tournament_id=NEW.id AND NOT p.is_bot AND q.checked_in_at IS NOT NULL AND q.status IN ('qualified','promoted');
      IF n<(r->>'minParticipants')::integer OR n<>(SELECT count(*) FROM tournament_participants WHERE tournament_id=NEW.id) THEN
        RAISE EXCEPTION 'Qualified checked-in entrants do not meet the published minimum';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tournament_competition_guard BEFORE INSERT OR UPDATE ON tournaments
FOR EACH ROW EXECUTE FUNCTION protect_tournament_competition_policy();

CREATE FUNCTION snapshot_tournament_qualification(event_id uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; result jsonb;
BEGIN
  SELECT * INTO e FROM tournaments WHERE id=event_id FOR UPDATE;
  IF NOT FOUND OR e.eligibility_mode<>'top_n' THEN RAISE EXCEPTION 'Top-N qualification event required'; END IF;
  SELECT jsonb_build_object('capturedAt',captured_at,'candidateCount',candidate_count,'version',version,'alreadyCaptured',true)
    INTO result FROM tournament_qualification_snapshots WHERE tournament_id=e.id AND version=e.qualification_version;
  IF result IS NOT NULL THEN RETURN result; END IF;
  IF e.status NOT IN ('upcoming','registration') OR now()<(e.qualification_rules->>'cutoffAt')::timestamptz THEN
    RAISE EXCEPTION 'Qualification snapshot is not due';
  END IF;
  -- All ratings, history, eligibility and the actual MVCC snapshot timestamp
  -- are read in this single statement. Never use leaderboard projections.
  WITH snapshot_clock AS MATERIALIZED (SELECT clock_timestamp() captured_at,pg_current_snapshot()::text database_snapshot),
  records AS MATERIALIZED (
    SELECT s.user_id,CASE WHEN e.rating_source='global' THEN s.value ELSE s.value->e.rating_topic END data
    FROM storage s WHERE s.collection='player_data' AND s.key=CASE WHEN e.rating_source='global' THEN 'global_mmr' ELSE 'category_mmr' END
      AND competition_account_eligible(s.user_id)
  ), valid AS MATERIALIZED (
    SELECT user_id,competition_number(data->'mmr') rating,competition_number(data#>'{qualification,games}') games,
      competition_number(data#>'{qualification,wins}') wins,
      (SELECT count(*)::integer FROM jsonb_each(CASE WHEN jsonb_typeof(data#>'{qualification,opponents}')='object'
        THEN data#>'{qualification,opponents}' ELSE '{}' END) x WHERE competition_number(x.value)>0) distinct_opponents,
      competition_number(data#>'{qualification,lastPlayedAt}') last_played_ms
    FROM records WHERE data#>>'{qualification,seasonId}'=e.qualification_rules->>'seasonId'
  ), eligible AS MATERIALIZED (
    SELECT *,row_number() OVER(ORDER BY rating DESC,distinct_opponents DESC,wins DESC,user_id ASC)::integer rank
    FROM valid WHERE rating BETWEEN 0 AND 10000 AND rating=trunc(rating)
      AND games>=(e.qualification_rules->>'minGames')::integer AND games=trunc(games) AND games<=10000000
      AND wins BETWEEN 0 AND games AND wins=trunc(wins)
      AND distinct_opponents>=(e.qualification_rules->>'minOpponents')::integer
      AND last_played_ms BETWEEN extract(epoch FROM ((SELECT captured_at FROM snapshot_clock)-make_interval(days=>(e.qualification_rules->>'activityDays')::integer)))*1000
        AND extract(epoch FROM (SELECT captured_at FROM snapshot_clock))*1000
  ), header AS (
    INSERT INTO tournament_qualification_snapshots(tournament_id,version,scheduled_at,captured_at,database_snapshot,rules,rating_source,rating_topic,candidate_count)
    SELECT e.id,e.qualification_version,(e.qualification_rules->>'cutoffAt')::timestamptz,c.captured_at,c.database_snapshot,
      e.qualification_rules||'{"snapshotSemantics":"committed_database_snapshot","distinctOpponentLimit":64,"tieOrder":"rating_desc,tracked_distinct_opponents_desc,wins_desc,user_id_asc"}'::jsonb,
      e.rating_source,e.rating_topic,(SELECT count(*) FROM eligible) FROM snapshot_clock c RETURNING *
  ), selected AS (
    INSERT INTO tournament_qualifiers(tournament_id,version,user_id,rank,rating,games,wins,distinct_opponents,last_played_at,status)
    SELECT h.tournament_id,h.version,p.user_id,p.rank,p.rating,p.games,p.wins,p.distinct_opponents,to_timestamp(p.last_played_ms/1000),
      CASE WHEN p.rank<=(e.qualification_rules->>'topN')::integer THEN 'qualified' ELSE 'reserve' END
    FROM eligible p CROSS JOIN header h WHERE p.rank<=(e.qualification_rules->>'topN')::integer+(e.qualification_rules->>'reserveCount')::integer
    RETURNING *
  ), notifications AS (
    INSERT INTO tournament_qualification_outbox(tournament_id,version,user_id,event)
    SELECT tournament_id,version,user_id,status FROM selected ON CONFLICT DO NOTHING
  ) SELECT jsonb_build_object('capturedAt',h.captured_at,'candidateCount',h.candidate_count,'version',h.version,'alreadyCaptured',false)
    INTO result FROM header h;
  RETURN result;
END $$;

CREATE FUNCTION register_qualified_tournament_player(event_id uuid,player uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; q tournament_qualifiers%ROWTYPE; participant uuid;
BEGIN
  SELECT * INTO e FROM tournaments WHERE id=event_id FOR UPDATE;
  IF NOT FOUND OR e.eligibility_mode<>'top_n' THEN RAISE EXCEPTION 'Top-N qualification event required'; END IF;
  IF e.status<>'registration' OR now() NOT BETWEEN e.registration_start AND e.registration_end
    OR now()>(e.qualification_rules->>'checkInDeadline')::timestamptz THEN RAISE EXCEPTION 'Qualification check-in is closed'; END IF;
  IF NOT competition_account_eligible(player) THEN RAISE EXCEPTION 'Account is not eligible'; END IF;
  SELECT * INTO q FROM tournament_qualifiers WHERE tournament_id=e.id AND version=e.qualification_version AND user_id=player FOR UPDATE;
  IF NOT FOUND OR q.status NOT IN ('qualified','promoted','reserve') THEN RAISE EXCEPTION 'You are not on the frozen qualification or reserve list'; END IF;
  UPDATE tournament_qualifiers SET checked_in_at=coalesce(checked_in_at,now()) WHERE tournament_id=e.id AND version=e.qualification_version AND user_id=player;
  INSERT INTO tournament_qualification_outbox(tournament_id,version,user_id,event) VALUES(e.id,e.qualification_version,player,'checked_in') ON CONFLICT DO NOTHING;
  IF q.status='reserve' THEN RETURN jsonb_build_object('success',true,'waitlisted',true,'position',q.rank-(e.qualification_rules->>'topN')::integer,'qualifiedReserve',true); END IF;
  SELECT id INTO participant FROM tournament_participants WHERE tournament_id=e.id AND user_id=player;
  IF participant IS NULL THEN
    IF e.registered_count >= (e.qualification_rules->>'topN')::integer THEN RAISE EXCEPTION 'Qualification capacity reached'; END IF;
    INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,checked_in_at)
      VALUES(e.id,player,q.rating,now()) RETURNING id INTO participant;
  END IF;
  RETURN jsonb_build_object('success',true,'participantId',participant,'checkedIn',true);
END $$;

CREATE FUNCTION finalize_tournament_qualification(event_id uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; s tournament_qualification_snapshots%ROWTYPE; reserve_row record; needed integer; n integer;
BEGIN
  SELECT * INTO e FROM tournaments WHERE id=event_id FOR UPDATE;
  IF NOT FOUND OR e.eligibility_mode<>'top_n' THEN RETURN '{}'::jsonb; END IF;
  SELECT * INTO s FROM tournament_qualification_snapshots WHERE tournament_id=e.id AND version=e.qualification_version FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Qualification snapshot has not been captured'; END IF;
  IF s.finalized_at IS NOT NULL THEN RETURN jsonb_build_object('alreadyFinalized',true); END IF;
  IF now()<(e.qualification_rules->>'checkInDeadline')::timestamptz THEN RAISE EXCEPTION 'Qualification check-in is still open'; END IF;
  UPDATE tournament_qualifiers SET status='expired' WHERE tournament_id=e.id AND version=e.qualification_version
    AND status IN ('qualified','promoted','reserve') AND (checked_in_at IS NULL OR NOT competition_account_eligible(user_id));
  DELETE FROM tournament_participants p WHERE p.tournament_id=e.id AND EXISTS(SELECT 1 FROM tournament_qualifiers q
    WHERE q.tournament_id=e.id AND q.version=e.qualification_version AND q.user_id=p.user_id AND q.status IN ('expired','declined'));
  SELECT (e.qualification_rules->>'topN')::integer-count(*) INTO needed FROM tournament_qualifiers
    WHERE tournament_id=e.id AND version=e.qualification_version AND status IN ('qualified','promoted') AND checked_in_at IS NOT NULL;
  FOR reserve_row IN SELECT * FROM tournament_qualifiers WHERE tournament_id=e.id AND version=e.qualification_version
    AND status='reserve' AND checked_in_at IS NOT NULL ORDER BY rank LIMIT greatest(needed,0) FOR UPDATE LOOP
    UPDATE tournament_qualifiers SET status='promoted' WHERE tournament_id=e.id AND version=e.qualification_version AND user_id=reserve_row.user_id;
    INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,checked_in_at) VALUES(e.id,reserve_row.user_id,reserve_row.rating,reserve_row.checked_in_at) ON CONFLICT(tournament_id,user_id) DO NOTHING;
    INSERT INTO tournament_qualification_outbox(tournament_id,version,user_id,event) VALUES(e.id,e.qualification_version,reserve_row.user_id,'promoted') ON CONFLICT DO NOTHING;
  END LOOP;
  -- Compress surviving qualification order into seeds so reserve rank 101 can
  -- occupy an available seed in the 128-slot bracket. Never use signup order.
  WITH ordered AS (SELECT p.id,row_number() OVER(ORDER BY q.rank)::integer seed FROM tournament_participants p JOIN tournament_qualifiers q
    ON q.tournament_id=p.tournament_id AND q.user_id=p.user_id AND q.version=e.qualification_version WHERE p.tournament_id=e.id)
    UPDATE tournament_participants p SET seed_number=o.seed FROM ordered o WHERE p.id=o.id;
  UPDATE tournament_qualification_snapshots SET finalized_at=now() WHERE tournament_id=e.id AND version=e.qualification_version;
  SELECT count(*) INTO n FROM tournament_participants WHERE tournament_id=e.id;
  RETURN jsonb_build_object('alreadyFinalized',false,'checkedInCount',n,'minimumMet',n>=(e.qualification_rules->>'minParticipants')::integer);
END $$;

CREATE FUNCTION decline_tournament_qualification(event_id uuid,player uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE;
BEGIN
  SELECT * INTO e FROM tournaments WHERE id=event_id FOR UPDATE;
  IF NOT FOUND OR e.eligibility_mode<>'top_n' OR e.status NOT IN ('upcoming','registration')
    OR now()>(e.qualification_rules->>'checkInDeadline')::timestamptz THEN RAISE EXCEPTION 'Qualification withdrawal is closed'; END IF;
  UPDATE tournament_qualifiers SET status='declined' WHERE tournament_id=e.id AND version=e.qualification_version AND user_id=player;
  DELETE FROM tournament_participants WHERE tournament_id=e.id AND user_id=player;
  RETURN true;
END $$;

-- Inbox delivery is committed independently of qualification. Existing push
-- dispatch can retry its notification row; provider errors cannot undo entry.
CREATE FUNCTION deliver_tournament_qualification_notifications(batch_size integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE o record; notification uuid; delivered integer=0;
BEGIN
  FOR o IN SELECT q.*,t.name FROM tournament_qualification_outbox q JOIN tournaments t ON t.id=q.tournament_id
    WHERE q.delivered_at IS NULL AND q.attempts<8 ORDER BY q.created_at,q.id LIMIT least(greatest(batch_size,1),200) FOR UPDATE OF q SKIP LOCKED LOOP
    BEGIN
      INSERT INTO notifications(user_id,type,title,body,data,action_url)
      VALUES(o.user_id,'system',CASE o.event WHEN 'qualified' THEN 'Tournament qualification confirmed' WHEN 'reserve' THEN 'Tournament reserve place'
        WHEN 'promoted' THEN 'Promoted to the tournament' ELSE 'Tournament check-in confirmed' END,
        o.name||CASE WHEN o.event IN ('qualified','reserve') THEN ': check in before the published deadline.' ELSE ': your place is confirmed.' END,
        jsonb_build_object('tournamentId',o.tournament_id,'qualificationVersion',o.version,'qualificationEvent',o.event),'/tournaments/'||o.tournament_id)
      RETURNING id INTO notification;
      UPDATE tournament_qualification_outbox SET notification_id=notification,delivered_at=now(),attempts=attempts+1,error=NULL WHERE id=o.id;
      delivered=delivered+1;
    EXCEPTION WHEN OTHERS THEN UPDATE tournament_qualification_outbox SET attempts=attempts+1,error=left(SQLERRM,1000) WHERE id=o.id;
    END;
  END LOOP;
  RETURN delivered;
END $$;

-- New prizes accrue a separate competition-points balance with an idempotent
-- placement grant. This never affects skill MMR or qualification history.
CREATE TABLE tournament_competition_point_grants (
  tournament_id uuid NOT NULL REFERENCES tournaments(id),user_id uuid NOT NULL,reward_key text NOT NULL,
  points integer NOT NULL CHECK(points>0),created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(tournament_id,user_id,reward_key)
);
CREATE TABLE competition_point_balances(user_id uuid PRIMARY KEY,points bigint NOT NULL DEFAULT 0);
CREATE FUNCTION award_tournament_competition_points(event_id uuid,player uuid,placement text,amount integer) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF amount<=0 OR amount>1000000 THEN RAISE EXCEPTION 'Invalid competition points'; END IF;
  INSERT INTO tournament_competition_point_grants VALUES(event_id,player,placement,amount,now()) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO competition_point_balances(user_id,points) VALUES(player,amount) ON CONFLICT(user_id) DO UPDATE SET points=competition_point_balances.points+excluded.points;
  RETURN true;
END $$;

ALTER TABLE tournaments ALTER COLUMN rewards SET DEFAULT
  '{"1st":{"competition_points":100},"2nd":{"competition_points":50},"3rd":{"competition_points":25},"top8":{"competition_points":10},"participant":{}}'::jsonb;
ALTER TABLE tournament_matches DROP CONSTRAINT tournament_matches_status_check;
ALTER TABLE tournament_matches ADD CONSTRAINT tournament_matches_status_check CHECK(status IN ('pending','ready','in_progress','completed','bye','forfeit','tiebreak_pending'));
ALTER TABLE tournament_matches ADD COLUMN tiebreak_replays integer NOT NULL DEFAULT 0;
ALTER TABLE tournament_matches ADD COLUMN tiebreak_runtime_ids jsonb NOT NULL DEFAULT '[]';
ALTER TABLE tournament_matches ADD COLUMN tiebreak_excluded_question_ids jsonb NOT NULL DEFAULT '[]';

CREATE FUNCTION replay_tournament_tiebreak(match_id uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE m tournament_matches%ROWTYPE; e tournaments%ROWTYPE; ids jsonb; available integer;
BEGIN
  SELECT t.* INTO e FROM tournaments t JOIN tournament_matches tm ON tm.tournament_id=t.id WHERE tm.id=match_id FOR UPDATE OF t;
  SELECT * INTO m FROM tournament_matches WHERE id=match_id FOR UPDATE;
  IF NOT FOUND OR e.status<>'in_progress' OR m.status<>'tiebreak_pending' THEN RAISE EXCEPTION 'A pending tiebreak in a running event is required'; END IF;
  IF m.tiebreak_replays>=2 THEN RAISE EXCEPTION 'Two replay attempts exhausted; explicit admin adjudication is required'; END IF;
  IF jsonb_array_length(m.tiebreak_runtime_ids)=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(m.tiebreak_runtime_ids) r
    WHERE NOT EXISTS(SELECT 1 FROM progression_sources s WHERE s.match_id=r.value AND s.facts->>'tournamentMatchId'=m.id::text)) THEN
    RAISE EXCEPTION 'Previous game evidence is pending; retry when its durable completion is available';
  END IF;
  SELECT coalesce(jsonb_agg(DISTINCT q->>'questionId'),'[]') INTO ids
    FROM progression_sources s CROSS JOIN LATERAL jsonb_array_elements(s.facts->'questions') q
    WHERE s.match_id IN(SELECT jsonb_array_elements_text(m.tiebreak_runtime_ids)) AND s.facts->>'tournamentMatchId'=m.id::text;
  SELECT count(*) INTO available FROM tournament_question_snapshots q WHERE q.tournament_id=e.id AND q.category=m.category
    AND NOT (ids ? q.question_id::text);
  IF available<(e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END) THEN
    RAISE EXCEPTION 'Frozen content has too few unused questions for a full tiebreak replay';
  END IF;
  UPDATE tournament_matches SET status='ready',tiebreak_replays=tiebreak_replays+1,tiebreak_excluded_question_ids=ids,
    ready_at=now(),started_at=NULL,nakama_match_id=NULL,ready_player1=false,ready_player2=false,ready_revision=ready_revision+1
    WHERE id=match_id;
  RETURN true;
END $$;

ALTER TABLE tournaments ADD COLUMN frozen_rating_categories jsonb;
UPDATE tournaments t SET frozen_rating_categories=(SELECT jsonb_object_agg(q.category,jsonb_build_object(
  'id',q.category,'categoryKey',q.category,'parentId',NULL,'ratingPolicy','global','ratingPolicyVersion',1))
  FROM (SELECT DISTINCT category FROM tournament_question_snapshots WHERE tournament_id=t.id) q)
WHERE t.content_frozen_at IS NOT NULL;

CREATE OR REPLACE FUNCTION validate_and_freeze_tournament_content() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE readiness jsonb; starting boolean=false; configuring boolean=false; required integer;
BEGIN
  IF TG_OP='INSERT' THEN configuring=true;
  ELSE
    starting=NEW.status='in_progress' AND OLD.status IN ('upcoming','registration');
    configuring=ROW(NEW.category,NEW.question_pool_ids,NEW.question_count,NEW.overtime_enabled) IS DISTINCT FROM ROW(OLD.category,OLD.question_pool_ids,OLD.question_count,OLD.overtime_enabled);
  END IF;
  IF NOT starting AND NOT configuring THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND OLD.content_frozen_at IS NOT NULL AND configuring THEN RAISE EXCEPTION 'Tournament content is fixed after it starts'; END IF;
  PERFORM pg_advisory_xact_lock(66001);
  PERFORM q.id FROM questions q JOIN tournament_eligible_questions(NEW.category,NEW.question_pool_ids) e ON e.id=q.id ORDER BY q.id FOR SHARE OF q;
  required=NEW.question_count+CASE WHEN NEW.overtime_enabled THEN 15 ELSE 0 END;
  readiness=tournament_content_readiness(NEW.category,NEW.question_pool_ids,required);
  IF NOT (readiness->>'ready')::boolean THEN RAISE EXCEPTION 'Tournament content is not ready (including overtime reserves): %',readiness->'errors'; END IF;
  IF starting THEN
    INSERT INTO tournament_question_snapshots(tournament_id,question_id,category,revision,content)
    SELECT NEW.id,q.id,q.category,q.revision,to_jsonb(q) FROM tournament_eligible_questions(NEW.category,NEW.question_pool_ids) q
    WHERE q.category IN (SELECT t->>'category' FROM jsonb_array_elements(readiness->'topics') t WHERE (t->>'ready')::boolean);
    WITH RECURSIVE rating_tree AS (
      SELECT c.* FROM categories c WHERE category_key IN (SELECT t->>'category' FROM jsonb_array_elements(readiness->'topics') t WHERE (t->>'ready')::boolean)
      UNION SELECT p.* FROM categories p JOIN rating_tree child ON child.parent_id=p.id
    ) SELECT jsonb_object_agg(category_key,jsonb_build_object('id',id,'categoryKey',category_key,'parentId',parent_id,
      'ratingPolicy',rating_policy,'ratingPolicyVersion',rating_policy_version)) INTO NEW.frozen_rating_categories FROM rating_tree;
    NEW.content_frozen_at=now();
  END IF;
  RETURN NEW;
END; $$;

CREATE FUNCTION guard_qualified_tournament_participant() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; q tournament_qualifiers%ROWTYPE; expected_seed integer;
BEGIN
  SELECT * INTO e FROM tournaments WHERE id=NEW.tournament_id FOR UPDATE;
  IF e.eligibility_mode<>'top_n' THEN RETURN NEW; END IF;
  SELECT * INTO q FROM tournament_qualifiers WHERE tournament_id=e.id AND version=e.qualification_version AND user_id=NEW.user_id;
  IF NEW.is_bot OR NOT FOUND OR q.status NOT IN ('qualified','promoted') OR q.checked_in_at IS NULL THEN
    RAISE EXCEPTION 'Only frozen qualified checked-in humans can enter this event';
  END IF;
  IF TG_OP='UPDATE' AND NEW.seed_number IS DISTINCT FROM OLD.seed_number
    AND EXISTS(SELECT 1 FROM tournament_qualification_snapshots WHERE tournament_id=e.id AND version=e.qualification_version AND finalized_at IS NOT NULL) THEN
    SELECT count(*) INTO expected_seed FROM tournament_qualifiers x JOIN tournament_participants p
      ON p.tournament_id=x.tournament_id AND p.user_id=x.user_id WHERE x.tournament_id=e.id AND x.version=e.qualification_version
      AND x.status IN ('qualified','promoted') AND x.rank<=q.rank;
    IF NEW.seed_number IS DISTINCT FROM expected_seed THEN RAISE EXCEPTION 'Qualification seeds follow the frozen ranking'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER tournament_qualified_participant_guard BEFORE INSERT OR UPDATE OF seed_number,user_id,is_bot ON tournament_participants
FOR EACH ROW EXECUTE FUNCTION guard_qualified_tournament_participant();
