-- Keep qualification actions in the same atomic audit/receipt boundary as other admin edits.
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['tournament_qualification_snapshots','tournament_qualifiers','tournament_qualification_outbox'] LOOP
    EXECUTE format('CREATE TRIGGER admin_mutation_row_audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION audit_admin_row_change()',table_name);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION protect_tournament_competition_policy() RETURNS trigger LANGUAGE plpgsql AS $$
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
      OR ((r->>'checkInDeadline')::timestamptz<=NEW.registration_start AND (
        TG_OP='INSERT' OR NEW.registration_start IS DISTINCT FROM OLD.registration_start
        OR NEW.registration_end IS DISTINCT FROM OLD.registration_end
        OR NEW.tournament_start IS DISTINCT FROM OLD.tournament_start
        OR NEW.qualification_rules IS DISTINCT FROM OLD.qualification_rules
        OR (NEW.status='in_progress' AND OLD.status IN ('upcoming','registration'))))
      OR (r->>'checkInDeadline')::timestamptz>NEW.registration_end OR (r->>'checkInDeadline')::timestamptz>NEW.tournament_start THEN
      RAISE EXCEPTION 'Check-in must close after registration opens and the snapshot, and by registration close and tournament start';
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

-- Manual retries may only deliver the selected event; cron retains global batching.
CREATE FUNCTION deliver_tournament_qualification_notifications(batch_size integer, event_id uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE o record; notification uuid; delivered integer=0;
BEGIN
  FOR o IN SELECT q.*,t.name FROM tournament_qualification_outbox q JOIN tournaments t ON t.id=q.tournament_id
    WHERE (event_id IS NULL OR q.tournament_id=event_id) AND q.delivered_at IS NULL AND q.attempts<8 ORDER BY q.created_at,q.id LIMIT least(greatest(batch_size,1),200) FOR UPDATE OF q SKIP LOCKED LOOP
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
CREATE OR REPLACE FUNCTION deliver_tournament_qualification_notifications(batch_size integer DEFAULT 100)
RETURNS integer LANGUAGE sql AS $$
  SELECT deliver_tournament_qualification_notifications(batch_size, NULL::uuid)
$$;
CREATE INDEX IF NOT EXISTS tournament_qualification_push_pending_idx
  ON tournament_qualification_outbox(telegram_next_attempt_at,created_at,id)
  WHERE delivered_at IS NOT NULL AND telegram_status='pending' AND telegram_attempts<5;
