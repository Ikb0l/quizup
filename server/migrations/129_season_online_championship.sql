-- Online season finals hand their accepted, frozen roster to the existing
-- tournament engine. Published in-person events retain their original workflow.
ALTER TABLE season_championships ADD COLUMN tournament_id uuid UNIQUE REFERENCES tournaments(id);
ALTER TABLE season_championships ADD COLUMN created_by uuid;
ALTER TABLE season_championships ADD COLUMN automation_reason text;
ALTER TABLE season_championships ADD COLUMN automation_checked_at timestamptz;

ALTER FUNCTION season_championship_validate_config(jsonb) RENAME TO season_championship_validate_base_config;
CREATE FUNCTION season_championship_validate_config(p jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE o jsonb; k text;
BEGIN
 PERFORM season_championship_validate_base_config(p);
 IF p ? 'delivery' AND (jsonb_typeof(p->'delivery')<>'string' OR p->>'delivery' NOT IN('online','in_person')) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_DELIVERY'; END IF;
 IF p->>'delivery'='online' THEN
  o=p->'online';
  IF (p->>'capacity')::integer NOT BETWEEN 2 AND 128 OR o IS NULL OR jsonb_typeof(o)<>'object'
   OR NOT(o ?& ARRAY['format','qualificationMode','reserveCount','minParticipants','questionCount','timePerQuestionMs','earlyBestOf','semifinalBestOf','finalBestOf','grandFinalReset','allowSpectators','startMode','resultsMode','startGraceMinutes'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(o) key WHERE key NOT IN('format','qualificationMode','reserveCount','minParticipants','questionCount','timePerQuestionMs','earlyBestOf','semifinalBestOf','finalBestOf','grandFinalReset','allowSpectators','startMode','resultsMode','startGraceMinutes','topicKey','questionPoolIds')) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_CONFIG'; END IF;
  FOREACH k IN ARRAY ARRAY['questionCount','timePerQuestionMs','minParticipants','reserveCount','earlyBestOf','semifinalBestOf','finalBestOf','startGraceMinutes'] LOOP
   IF jsonb_typeof(o->k) IS DISTINCT FROM 'number' OR (o->>k)::numeric<>trunc((o->>k)::numeric) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_CONFIG'; END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['format','qualificationMode','startMode','resultsMode'] LOOP
   IF jsonb_typeof(o->k) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_CONFIG'; END IF;
  END LOOP;
  IF (o->>'questionCount')::integer NOT BETWEEN 3 AND 50 OR (o->>'timePerQuestionMs')::integer NOT BETWEEN 5000 AND 60000
   OR (o->>'minParticipants')::integer NOT BETWEEN 2 AND (p->>'capacity')::integer OR (o->>'reserveCount')::integer NOT BETWEEN 0 AND 1000
   OR (o->>'startGraceMinutes')::integer NOT BETWEEN 5 AND 120
   OR (o->>'earlyBestOf')::integer NOT IN(1,3,5) OR (o->>'semifinalBestOf')::integer NOT IN(1,3,5) OR (o->>'finalBestOf')::integer NOT IN(1,3,5)
   OR jsonb_typeof(o->'grandFinalReset') IS DISTINCT FROM 'boolean' OR jsonb_typeof(o->'allowSpectators') IS DISTINCT FROM 'boolean'
   OR o->>'format' NOT IN('single_elimination','double_elimination') OR o->>'qualificationMode' NOT IN('automatic','review')
   OR o->>'startMode' NOT IN('scheduled','manual') OR o->>'resultsMode' NOT IN('automatic','review') THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_CONFIG'; END IF;
  IF o ? 'topicKey' AND (jsonb_typeof(o->'topicKey') IS DISTINCT FROM 'string' OR o->>'topicKey'!~'^[a-zA-Z0-9_-]{1,100}$') THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_ONLINE_TOPIC'; END IF;
  IF o ? 'questionPoolIds' THEN
   IF jsonb_typeof(o->'questionPoolIds') IS DISTINCT FROM 'array' OR jsonb_array_length(o->'questionPoolIds')>500 THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_QUESTION_POOL'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(o->'questionPoolIds') v WHERE jsonb_typeof(v) IS DISTINCT FROM 'string' OR v#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    OR (SELECT count(DISTINCT v) FROM jsonb_array_elements_text(o->'questionPoolIds') v)<>jsonb_array_length(o->'questionPoolIds') THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_QUESTION_POOL'; END IF;
  END IF;
 ELSIF p ? 'online' THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_SETTINGS_REQUIRE_ONLINE'; END IF;
END $$;

CREATE FUNCTION season_online_championship_topic(p_season uuid,p_config jsonb) RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE rules jsonb=season_rules(p_season); topic text;
BEGIN
 topic=coalesce(p_config#>>'{online,topicKey}',CASE WHEN jsonb_array_length(rules->'topics')=1 THEN rules#>>'{topics,0,key}' END);
 IF topic IS NULL OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(rules->'topics') t WHERE t->>'key'=topic) THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_REQUIRES_PUBLISHED_TOPIC'; END IF;
 IF NOT EXISTS(SELECT 1 FROM categories c WHERE c.category_key=topic AND c.is_active
  AND NOT EXISTS(SELECT 1 FROM categories child WHERE child.parent_id=c.id AND child.is_active)) THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_REQUIRES_ACTIVE_LEAF_TOPIC'; END IF;
 RETURN topic;
END $$;

-- Content is checked before publishing and again at roster handoff. The engine
-- freezes actual questions atomically when the scheduled bracket starts.
CREATE FUNCTION season_online_championship_ready(p_season uuid,p_config jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE readiness jsonb; topic text; pool uuid[];
BEGIN
 topic=season_online_championship_topic(p_season,p_config);
 SELECT array_agg(v::uuid) INTO pool FROM jsonb_array_elements_text(coalesce(p_config#>'{online,questionPoolIds}','[]'::jsonb)) v;
 readiness=tournament_content_readiness(topic,pool,(p_config#>>'{online,questionCount}')::integer+15);
 IF NOT coalesce((readiness->>'ready')::boolean,false) THEN RAISE EXCEPTION 'CHAMPIONSHIP_CONTENT_UNAVAILABLE: %',readiness->'errors'; END IF;
END $$;

ALTER FUNCTION season_championship_overview(uuid,uuid,boolean) RENAME TO season_championship_base_overview;
CREATE FUNCTION season_championship_overview(p_season uuid,p_user uuid,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb; c season_championships%ROWTYPE; t tournaments%ROWTYPE; stage text; reason text; entrants integer;
BEGIN
 result=season_championship_base_overview(p_season,p_user,p_admin);
 SELECT * INTO c FROM season_championships WHERE season_id=p_season AND(p_admin OR state<>'draft');
 IF c.config->>'delivery' IS DISTINCT FROM 'online' THEN RETURN result; END IF;
 SELECT * INTO t FROM tournaments WHERE id=c.tournament_id;
 SELECT count(*) INTO entrants FROM season_championship_candidates WHERE championship_id=c.id AND review='verified' AND invitation IN('accepted','checked_in');
 reason=c.automation_reason;
 IF c.state NOT IN('completed','cancelled') AND c.outcome_revision IS NOT NULL AND c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=c.season_id) THEN reason='source_changed'; END IF;
 stage=CASE WHEN c.state='cancelled' OR t.status='cancelled' THEN 'cancelled' WHEN c.state='completed' THEN 'completed'
  WHEN reason IS NOT NULL THEN 'attention' WHEN t.status='paused' THEN 'paused' WHEN t.status='in_progress' THEN 'playing'
  WHEN t.status='completed' AND c.config#>>'{online,resultsMode}'='review' THEN 'results_review' WHEN t.status='completed' THEN 'playing'
  WHEN c.tournament_id IS NOT NULL AND c.config#>>'{online,startMode}'='manual' THEN 'awaiting_start' WHEN c.tournament_id IS NOT NULL THEN 'scheduled' WHEN c.state='inviting' THEN 'inviting' ELSE 'waiting_for_season' END;
 RETURN result||jsonb_build_object('online',jsonb_build_object('tournamentId',c.tournament_id,'status',stage,'tournamentStatus',t.status,
  'entrants',entrants,'minimumEntrants',(c.config#>>'{online,minParticipants}')::integer,'reason',reason));
END $$;

-- A linked event is managed by its published season final. Entry is additionally
-- protected by the existing top-N frozen-human roster guard.
CREATE FUNCTION guard_season_final_tournament() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE;
BEGIN
 SELECT * INTO c FROM season_championships WHERE tournament_id=OLD.id;
 IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CHAMPIONSHIP_LINKED_TOURNAMENT_IMMUTABLE'; END IF;
 IF ROW(NEW.name,NEW.description,NEW.format,NEW.bracket_size,NEW.category,NEW.question_count,NEW.time_per_question_ms,NEW.registration_start,NEW.registration_end,NEW.tournament_start,
  NEW.qualification_rules,NEW.eligibility_mode,NEW.rating_source,NEW.rating_topic,NEW.match_rating_mode,NEW.rewards,NEW.placement_reward_policy,NEW.bot_policy,NEW.seeding_mode,NEW.best_of_by_round,NEW.question_pool_ids,NEW.overtime_enabled)
 IS DISTINCT FROM ROW(OLD.name,OLD.description,OLD.format,OLD.bracket_size,OLD.category,OLD.question_count,OLD.time_per_question_ms,OLD.registration_start,OLD.registration_end,OLD.tournament_start,
  OLD.qualification_rules,OLD.eligibility_mode,OLD.rating_source,OLD.rating_topic,OLD.match_rating_mode,OLD.rewards,OLD.placement_reward_policy,OLD.bot_policy,OLD.seeding_mode,OLD.best_of_by_round,OLD.question_pool_ids,OLD.overtime_enabled) THEN
  RAISE EXCEPTION 'CHAMPIONSHIP_LINKED_TOURNAMENT_CONFIG_FROZEN'; END IF;
 IF NEW.status='in_progress' AND OLD.status<>'in_progress' THEN
  IF c.state<>'check_in' OR c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=c.season_id)
   OR c.automation_reason IS NOT NULL THEN RAISE EXCEPTION 'CHAMPIONSHIP_TOURNAMENT_ON_HOLD'; END IF;
  IF NEW.tournament_start>now() THEN RAISE EXCEPTION 'CHAMPIONSHIP_SCHEDULED_START_NOT_REACHED'; END IF;
  IF EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=NEW.id AND p.status IN('registered','active') AND NOT season_account_eligible(p.user_id)) THEN
   RAISE EXCEPTION 'CHAMPIONSHIP_ENTRANT_REVIEW_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER a_season_final_tournament_guard BEFORE UPDATE OR DELETE ON tournaments FOR EACH ROW EXECUTE FUNCTION guard_season_final_tournament();

CREATE FUNCTION guard_season_final_participant_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM season_championships WHERE tournament_id=OLD.tournament_id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_FROZEN_ROSTER_USE_DISQUALIFICATION'; END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER season_final_participant_delete_guard BEFORE DELETE ON tournament_participants FOR EACH ROW EXECUTE FUNCTION guard_season_final_participant_delete();

CREATE FUNCTION season_online_championship_handoff(p_id uuid) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE; rules jsonb; settings jsonb; tid uuid; topic text; cap integer; size integer=8; n integer; rounds integer; entry record; seeds integer=0; qrules jsonb; bestof jsonb; losers jsonb; pool uuid[];
BEGIN
 SELECT * INTO c FROM season_championships WHERE id=p_id FOR UPDATE;
 IF c.tournament_id IS NOT NULL THEN RETURN c.tournament_id; END IF;
 IF c.config->>'delivery' IS DISTINCT FROM 'online' OR c.state<>'inviting' OR season_ms(now())<(c.config->>'rsvpDeadlineMs')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_HANDOFF_NOT_READY'; END IF;
 IF c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=c.season_id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_SOURCE_CHANGED'; END IF;
 PERFORM season_online_championship_ready(c.season_id,c.config);
 -- Eligibility is rechecked at the entry boundary; no unverified account enters.
 UPDATE season_championship_candidates SET review='disqualified',invitation='disqualified',review_reason='Account no longer eligible at online entry',revision=revision+1
  WHERE championship_id=c.id AND review<>'disqualified' AND NOT season_account_eligible(user_id);
 UPDATE season_championship_candidates SET invitation='expired',revision=revision+1 WHERE championship_id=c.id AND invitation IN('invited','review_pending','waitlisted');
 SELECT count(*) INTO n FROM season_championship_candidates WHERE championship_id=c.id AND review='verified' AND invitation='accepted';
 settings=c.config->'online'; cap=(c.config->>'capacity')::integer;
 IF n<(settings->>'minParticipants')::integer THEN
  UPDATE season_championships SET state='cancelled',automation_reason='insufficient_entrants',revision=revision+1,updated_at=now() WHERE id=c.id;
  RETURN NULL;
 END IF;
 IF n>cap THEN RAISE EXCEPTION 'CHAMPIONSHIP_CAPACITY_EXCEEDED'; END IF;
 WHILE size<cap LOOP size=size*2; END LOOP; rounds=log(2,size)::integer;
 rules=season_rules(c.season_id); topic=season_online_championship_topic(c.season_id,c.config);
 SELECT array_agg(v::uuid) INTO pool FROM jsonb_array_elements_text(coalesce(settings->'questionPoolIds','[]'::jsonb)) v;
 qrules=jsonb_build_object('source','season_final','seasonId',c.season_id,'seasonName',rules->'name','topN',cap,'reserveCount',0,
  'minGames',(rules#>>'{qualification,games}')::integer,'minOpponents',(rules#>>'{qualification,opponents}')::integer,'activityDays',365,
  'minParticipants',(settings->>'minParticipants')::integer,'cutoffAt',to_timestamp((rules->>'endsAtMs')::numeric/1000),
  'checkInDeadline',to_timestamp((c.config->>'rsvpDeadlineMs')::numeric/1000),'snapshotSemantics','finalized_season_outcome',
  'tieOrder','rating_desc,qualifying_games_desc,distinct_opponents_desc,rated_games_desc,user_id_asc','startMode',settings->'startMode','resultsMode',settings->'resultsMode');
 SELECT coalesce(jsonb_agg(CASE WHEN i=(rounds-1)*2 THEN (settings->>'finalBestOf')::integer WHEN i=(rounds-1)*2-1 THEN (settings->>'semifinalBestOf')::integer ELSE (settings->>'earlyBestOf')::integer END ORDER BY i),'[]'::jsonb)
 INTO losers FROM generate_series(1,CASE WHEN settings->>'format'='double_elimination' THEN (rounds-1)*2 ELSE 0 END) i;
 SELECT jsonb_build_object('opening',(settings->>'earlyBestOf')::integer,'winners',jsonb_agg(CASE WHEN i=rounds THEN (settings->>'finalBestOf')::integer WHEN i=rounds-1 THEN (settings->>'semifinalBestOf')::integer ELSE (settings->>'earlyBestOf')::integer END ORDER BY i),
  'losers',losers,'grand_final',(settings->>'finalBestOf')::integer,'default',(settings->>'earlyBestOf')::integer)
 INTO bestof FROM generate_series(1,rounds) i;
 INSERT INTO tournaments(name,description,format,bracket_size,category,min_mmr,max_mmr,question_count,time_per_question_ms,registration_start,registration_end,tournament_start,
  total_rounds,rewards,allow_spectators,created_by,question_pool_ids,seeding_mode,best_of_by_round,grand_final_reset,bot_policy,progression_eligible,
  rating_source,rating_topic,eligibility_mode,qualification_rules,match_rating_mode,overtime_enabled,placement_reward_policy,status)
 VALUES(c.config#>>'{title,en}',c.config#>>'{description,en}',settings->>'format',size,topic,0,10000,(settings->>'questionCount')::integer,(settings->>'timePerQuestionMs')::integer,
  c.frozen_at,to_timestamp((c.config->>'rsvpDeadlineMs')::numeric/1000),to_timestamp((c.config->>'eventStartsAtMs')::numeric/1000),rounds,'{}',(settings->>'allowSpectators')::boolean,c.created_by,pool,
  'mmr',bestof,(settings->>'grandFinalReset')::boolean,'{"enabled":false,"fillOnStart":false,"replaceMissingBeforeMatch":false}',false,
  'topic',topic,'top_n',qrules,'unrated',true,'progression','upcoming') RETURNING id INTO tid;
 INSERT INTO tournament_qualification_snapshots(tournament_id,version,scheduled_at,captured_at,database_snapshot,rules,rating_source,rating_topic,candidate_count,finalized_at)
 VALUES(tid,1,c.frozen_at,now(),'season:'||c.snapshot_id::text,qrules,'topic',topic,n,now());
 INSERT INTO tournament_qualifiers(tournament_id,version,user_id,rank,rating,games,wins,distinct_opponents,last_played_at,status,checked_in_at)
 SELECT tid,1,user_id,qualification_order,rating,qualifying_games,0,distinct_opponents,c.frozen_at,'qualified',responded_at
 FROM season_championship_candidates WHERE championship_id=c.id AND review='verified' AND invitation='accepted' ORDER BY qualification_order;
 -- The inherited guard owns seeds; compress accepted ranks without using signup order.
 FOR entry IN SELECT * FROM tournament_qualifiers WHERE tournament_id=tid ORDER BY rank LOOP
  seeds=seeds+1;
  INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,seed_number,status,checked_in_at,is_bot)
   VALUES(tid,entry.user_id,entry.rating,seeds,'registered',entry.checked_in_at,false);
 END LOOP;
 UPDATE season_championships SET tournament_id=tid,state='check_in',automation_reason=NULL,revision=revision+1,updated_at=now() WHERE id=c.id;
 INSERT INTO notifications(user_id,type,title,body,data,action_url)
 SELECT user_id,'system','Your online final is ready','Your place is confirmed. Open the tournament and be ready at the scheduled start.',
  jsonb_build_object('seasonId',c.season_id,'championshipId',c.id,'tournamentId',tid,'titleKey','championship.online.readyNotificationTitle','bodyKey','championship.online.readyNotificationBody'),'/tournaments/'||tid
 FROM tournament_participants WHERE tournament_id=tid;
 RETURN tid;
END $$;

CREATE FUNCTION season_online_championship_finish(p_id uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE; t tournaments%ROWTYPE; n integer;
BEGIN
 SELECT * INTO c FROM season_championships WHERE id=p_id FOR UPDATE;
 IF c.state='completed' THEN RETURN true; END IF;
 SELECT * INTO t FROM tournaments WHERE id=c.tournament_id FOR SHARE;
 IF c.state<>'check_in' OR t.status IS DISTINCT FROM 'completed' OR t.finalization_completed_at IS NULL THEN RETURN false; END IF;
 IF c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=c.season_id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_SOURCE_CHANGED'; END IF;
 -- A never-played bracket must not create a champion or prize claims.
 IF t.winner_id IS NULL OR NOT EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=t.id AND p.user_id=t.winner_id AND p.status='winner'
   AND season_account_eligible(p.user_id) AND EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id AND p.id IN(m.player1_participant_id,m.player2_participant_id)
    AND m.status='completed' AND m.started_at IS NOT NULL AND m.nakama_match_id IS NOT NULL AND m.forfeit_reason IS NULL)) THEN
  UPDATE season_championships SET state='cancelled',automation_reason='no_winner',revision=revision+1,updated_at=now() WHERE id=c.id; RETURN false;
 END IF;
 INSERT INTO season_championship_results(championship_id,user_id,place,note)
 SELECT c.id,p.user_id,p.final_placement,NULL FROM tournament_participants p JOIN season_championship_candidates a ON a.championship_id=c.id AND a.user_id=p.user_id
 WHERE p.tournament_id=t.id AND p.final_placement IS NOT NULL AND p.status NOT IN('disqualified','forfeited') AND a.review='verified'
  AND a.invitation='accepted' AND season_account_eligible(p.user_id)
  AND EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id AND p.id IN(m.player1_participant_id,m.player2_participant_id)
   AND m.status='completed' AND m.started_at IS NOT NULL AND m.nakama_match_id IS NOT NULL AND m.forfeit_reason IS NULL);
 SELECT count(*) INTO n FROM season_championship_results WHERE championship_id=c.id;
 IF NOT EXISTS(SELECT 1 FROM season_championship_results WHERE championship_id=c.id AND place=1) THEN RAISE EXCEPTION 'CHAMPIONSHIP_WINNER_REQUIRED'; END IF;
 UPDATE season_championship_candidates a SET invitation='checked_in',checked_in_at=t.completed_at,revision=revision+1 WHERE championship_id=c.id
  AND EXISTS(SELECT 1 FROM season_championship_results r WHERE r.championship_id=c.id AND r.user_id=a.user_id);
 INSERT INTO season_championship_honors(championship_id,user_id,kind) SELECT c.id,user_id,'finalist' FROM season_championship_results WHERE championship_id=c.id ON CONFLICT DO NOTHING;
 INSERT INTO season_championship_honors(championship_id,user_id,kind) SELECT c.id,user_id,'champion' FROM season_championship_results WHERE championship_id=c.id AND place=1 ON CONFLICT DO NOTHING;
 INSERT INTO season_championship_fulfillments(championship_id,user_id,prize_id,prize)
 SELECT c.id,r.user_id,p.value->>'id',p.value FROM season_championship_results r CROSS JOIN jsonb_array_elements(c.config->'prizes') p
 WHERE r.championship_id=c.id AND r.place<=(p.value->>'maximumPlace')::integer ON CONFLICT DO NOTHING;
 UPDATE season_championships SET state='completed',results_published_at=now(),results_revision=revision+1,automation_reason=NULL,revision=revision+1,updated_at=now() WHERE id=c.id;
 INSERT INTO notifications(user_id,type,title,body,data,action_url)
 SELECT user_id,'system','Online championship results','Your official finish and earned championship medals are now available.',
  jsonb_build_object('seasonId',c.season_id,'championshipId',c.id,'tournamentId',t.id,'titleKey','championship.online.resultsNotificationTitle','bodyKey','championship.online.resultsNotificationBody'),'/season/'||c.season_id
 FROM season_championship_results WHERE championship_id=c.id;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION season_championship_mutate(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_action text,p_body jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE;s seasons%ROWTYPE;a season_championship_candidates%ROWTYPE;f season_championship_fulfillments%ROWTYPE;
 saved season_championship_mutations%ROWTYPE;before_doc jsonb;after_doc jsonb;op_reason text;v jsonb;final season_finalizations%ROWTYPE;n integer;target uuid;
BEGIN
 IF p_actor IS NULL OR p_operation IS NULL OR p_hash IS NULL OR p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_OPERATION';END IF;
 -- Per-operation lock comes first so identical concurrent retries see the original receipt.
 PERFORM pg_advisory_xact_lock(hashtextextended('championship:'||p_operation::text,0));
 SELECT * INTO saved FROM season_championship_mutations WHERE operation_id=p_operation;
 IF FOUND THEN
  IF saved.actor_id<>p_actor OR saved.season_id<>p_season OR saved.action<>p_action OR saved.request_hash<>p_hash THEN RAISE EXCEPTION 'CHAMPIONSHIP_OPERATION_CONFLICT';END IF;
  RETURN saved.response;
 END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_SEASON_NOT_FOUND';END IF;
 -- Serialize creation and every capacity-affecting change without locking rating rows.
 PERFORM pg_advisory_xact_lock(hashtextextended('championship-season:'||p_season::text,0));
 SELECT * INTO c FROM season_championships WHERE season_id=p_season FOR UPDATE;
 before_doc=CASE WHEN c.id IS NULL THEN NULL ELSE season_championship_overview(p_season,p_actor,true) END;
 op_reason=trim(coalesce(p_body->>'reason',''));
 IF p_action<>'respond' AND(length(op_reason)<5 OR length(op_reason)>1000 OR op_reason~'[<>[:cntrl:]]') THEN RAISE EXCEPTION 'CHAMPIONSHIP_REASON_REQUIRED';END IF;
 IF p_action='save' THEN
  PERFORM season_championship_validate_config(p_body->'config');
  IF c.id IS NULL THEN
   IF p_expected<>0 THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
   INSERT INTO season_championships(season_id,created_by,config,config_hash) VALUES(p_season,p_actor,p_body->'config',season_hash(p_body->'config')) RETURNING * INTO c;
  ELSE
   IF c.state<>'draft' THEN RAISE EXCEPTION 'CHAMPIONSHIP_CONFIG_FROZEN';END IF;
   IF c.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
   UPDATE season_championships SET config=p_body->'config',config_hash=season_hash(p_body->'config'),revision=revision+1,updated_at=clock_timestamp() WHERE id=c.id;
  END IF;
 ELSE
  IF c.id IS NULL THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_CONFIGURED';END IF;
  IF c.state IN('completed','cancelled') AND p_action<>'fulfill' THEN RAISE EXCEPTION 'CHAMPIONSHIP_TERMINAL';END IF;
  IF c.frozen_at IS NOT NULL AND c.outcome_revision<>s.outcome_revision AND p_action NOT IN('cancel','fulfill') THEN RAISE EXCEPTION 'CHAMPIONSHIP_SOURCE_CHANGED';END IF;
  IF p_action IN('review','check_in','respond') THEN
   target=CASE WHEN p_action='respond' THEN p_actor ELSE (p_body->>'userId')::uuid END;
   SELECT * INTO a FROM season_championship_candidates WHERE championship_id=c.id AND user_id=target FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_CANDIDATE';END IF;
   IF a.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
   before_doc=jsonb_build_object('event',before_doc,'candidate',season_championship_candidate_json(a));
  ELSIF p_action='fulfill' THEN
   SELECT * INTO f FROM season_championship_fulfillments WHERE championship_id=c.id AND id=(p_body->>'fulfillmentId')::uuid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_PRIZE_NOT_FOUND';END IF;
   IF f.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
   before_doc=jsonb_build_object('event',before_doc,'fulfillment',to_jsonb(f));
  ELSIF c.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
  IF c.config->>'delivery'='online' AND p_action IN('open_check_in','check_in','publish_results') THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_AUTOMATED_OPERATION'; END IF;
  IF c.tournament_id IS NOT NULL AND p_action='review' THEN RAISE EXCEPTION 'CHAMPIONSHIP_USE_TOURNAMENT_MODERATION'; END IF;
  IF p_action='publish' THEN
   IF c.state<>'draft' OR s.lifecycle IN('draft','cancelled') OR (season_rules(s.id)->>'endsAtMs')::bigint>=(c.config->>'rsvpDeadlineMs')::bigint
    OR season_ms(clock_timestamp())>=(c.config->>'rsvpDeadlineMs')::bigint OR (coalesce(c.config->>'delivery','in_person')='in_person' AND trim(c.config#>>'{venue,en}')='') OR trim(c.config#>>'{rules,en}')=''
    OR trim(c.config#>>'{title,en}')='' OR trim(c.config#>>'{title,uz}')='' OR (coalesce(c.config->>'delivery','in_person')='in_person' AND trim(c.config#>>'{venue,uz}')='') OR trim(c.config#>>'{rules,uz}')='' THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_READY';END IF;
   IF c.config->>'delivery'='online' THEN
    IF (c.config->>'rsvpDeadlineMs')::bigint < (season_rules(s.id)->>'endsAtMs')::bigint+(season_rules(s.id)->>'maxMatchDurationMs')::bigint+3600000
     OR (c.config->>'eventStartsAtMs')::bigint-(c.config->>'rsvpDeadlineMs')::bigint<60000 THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_SCHEDULE_TOO_SHORT'; END IF;
    PERFORM season_online_championship_ready(s.id,c.config);
   END IF;
   UPDATE season_championships SET state='published' WHERE id=c.id;
  ELSIF p_action='qualify' THEN
   IF c.state<>'published' OR s.lifecycle NOT IN('finalized','archived') OR s.outcome_revision<1
    OR season_ms(clock_timestamp())>=(c.config->>'rsvpDeadlineMs')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_FINAL_SEASON_REQUIRED';END IF;
   SELECT * INTO final FROM season_finalizations WHERE season_id=s.id AND revision=s.outcome_revision;
   IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_FINAL_SEASON_REQUIRED';END IF;
   INSERT INTO season_championship_candidates(championship_id,user_id,qualification_order,season_place,rating,qualifying_games,distinct_opponents,rated_games)
   SELECT c.id,user_id,row_number() OVER(ORDER BY rating DESC,qualifying_games DESC,distinct_opponents DESC,rated_games DESC,user_id),place,rating,qualifying_games,distinct_opponents,rated_games
   FROM season_outcomes WHERE season_id=s.id AND revision=final.revision AND eligibility='eligible' AND qualified AND season_account_eligible(user_id)
   ORDER BY rating DESC,qualifying_games DESC,distinct_opponents DESC,rated_games DESC,user_id
   LIMIT CASE WHEN c.config->>'delivery'='online' THEN (c.config->>'capacity')::integer+(c.config#>>'{online,reserveCount}')::integer ELSE NULL END;
   UPDATE season_championships SET state='inviting',snapshot_id=final.snapshot_id,outcome_revision=final.revision,frozen_at=clock_timestamp() WHERE id=c.id;
   IF c.config->>'delivery'='online' AND c.config#>>'{online,qualificationMode}'='automatic' THEN
    UPDATE season_championship_candidates SET review='verified',review_reason='Qualified in finalized season and account eligibility verified automatically'
     WHERE championship_id=c.id;
   END IF;
   PERFORM season_championship_reseat(c.id);
  ELSIF p_action='review' THEN
   IF c.state NOT IN('inviting','check_in') OR a.review='disqualified' OR p_body->>'decision' NOT IN('verified','disqualified') THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVIEW_NOT_ALLOWED';END IF;
   IF p_body->>'decision'='verified' AND NOT season_account_eligible(a.user_id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_ACCOUNT_INELIGIBLE';END IF;
   IF c.state='check_in' AND p_body->>'decision'='verified' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVITATIONS_CLOSED';END IF;
   UPDATE season_championship_candidates SET review=p_body->>'decision',review_reason=op_reason,
    invitation=CASE WHEN p_body->>'decision'='disqualified' THEN 'disqualified' ELSE invitation END,revision=revision+1 WHERE championship_id=c.id AND user_id=a.user_id;
   PERFORM season_championship_reseat(c.id);
  ELSIF p_action='respond' THEN
   IF c.state<>'inviting' OR a.review<>'verified' OR a.invitation NOT IN('invited','accepted') OR NOT season_account_eligible(p_actor)
    OR season_ms(clock_timestamp())>=(c.config->>'rsvpDeadlineMs')::bigint OR p_body->>'response' NOT IN('accept','decline') THEN RAISE EXCEPTION 'CHAMPIONSHIP_RESPONSE_NOT_ALLOWED';END IF;
   IF p_body->>'response'='accept' AND a.invitation<>'invited' THEN RAISE EXCEPTION 'CHAMPIONSHIP_ALREADY_RESPONDED';END IF;
   UPDATE season_championship_candidates SET invitation=CASE WHEN p_body->>'response'='accept' THEN 'accepted' ELSE 'declined' END,
    responded_at=clock_timestamp(),revision=revision+1 WHERE championship_id=c.id AND user_id=a.user_id;
   op_reason='Player '||(p_body->>'response');PERFORM season_championship_reseat(c.id);
  ELSIF p_action='expire_invitations' THEN
   IF c.state<>'inviting' OR season_ms(clock_timestamp())<(c.config->>'rsvpDeadlineMs')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_DEADLINE_NOT_REACHED';END IF;
   UPDATE season_championship_candidates SET invitation='expired',revision=revision+1 WHERE championship_id=c.id AND invitation IN('invited','review_pending','waitlisted');
  ELSIF p_action='open_check_in' THEN
   IF c.state<>'inviting' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_STATE';END IF;
   IF season_ms(clock_timestamp())<(c.config->>'rsvpDeadlineMs')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_DEADLINE_NOT_REACHED';END IF;
   UPDATE season_championship_candidates SET invitation='expired',revision=revision+1 WHERE championship_id=c.id AND invitation IN('invited','review_pending','waitlisted');
   UPDATE season_championships SET state='check_in' WHERE id=c.id;
  ELSIF p_action='check_in' THEN
   IF c.state<>'check_in' OR a.review<>'verified' OR a.invitation<>'accepted' OR NOT season_account_eligible(a.user_id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_CHECK_IN_NOT_ALLOWED';END IF;
   UPDATE season_championship_candidates SET invitation='checked_in',checked_in_at=clock_timestamp(),revision=revision+1 WHERE championship_id=c.id AND user_id=a.user_id;
  ELSIF p_action='publish_results' THEN
   IF c.state<>'check_in' OR jsonb_typeof(p_body->'results')<>'array' OR jsonb_array_length(p_body->'results')=0 OR jsonb_array_length(p_body->'results')>(c.config->>'capacity')::integer THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_RESULTS';END IF;
   FOR v IN SELECT value FROM jsonb_array_elements(p_body->'results') LOOP
    IF jsonb_typeof(v->'place')<>'number' OR (v->>'place')::numeric<>trunc((v->>'place')::numeric) OR (v->>'place')::integer NOT BETWEEN 1 AND (c.config->>'capacity')::integer
     OR length(coalesce(v->>'note',''))>1000 OR coalesce(v->>'note','')~'[<>[:cntrl:]]'
     OR NOT EXISTS(SELECT 1 FROM season_championship_candidates WHERE championship_id=c.id AND user_id=(v->>'userId')::uuid AND review='verified' AND invitation='checked_in' AND season_account_eligible(user_id)) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_FINISHER';END IF;
    INSERT INTO season_championship_results(championship_id,user_id,place,note) VALUES(c.id,(v->>'userId')::uuid,(v->>'place')::integer,nullif(trim(v->>'note'),''));
   END LOOP;
   SELECT count(*) INTO n FROM season_championship_results WHERE championship_id=c.id;
   IF NOT EXISTS(SELECT 1 FROM season_championship_results WHERE championship_id=c.id AND place=1) THEN RAISE EXCEPTION 'CHAMPIONSHIP_WINNER_REQUIRED';END IF;
   INSERT INTO season_championship_honors(championship_id,user_id,kind) SELECT c.id,user_id,'finalist' FROM season_championship_results WHERE championship_id=c.id ON CONFLICT DO NOTHING;
   INSERT INTO season_championship_honors(championship_id,user_id,kind) SELECT c.id,user_id,'champion' FROM season_championship_results WHERE championship_id=c.id AND place=1 ON CONFLICT DO NOTHING;
   INSERT INTO season_championship_fulfillments(championship_id,user_id,prize_id,prize)
   SELECT c.id,r.user_id,p.value->>'id',p.value FROM season_championship_results r CROSS JOIN jsonb_array_elements(c.config->'prizes') p WHERE r.championship_id=c.id AND r.place<=(p.value->>'maximumPlace')::integer ON CONFLICT DO NOTHING;
   UPDATE season_championships SET state='completed',results_published_at=clock_timestamp(),results_revision=revision+1 WHERE id=c.id;
  ELSIF p_action='sync_online_results' THEN
   IF c.config->>'delivery' IS DISTINCT FROM 'online' OR c.state<>'check_in' THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_RESULTS_NOT_READY'; END IF;
   IF NOT season_online_championship_finish(c.id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_RESULTS_NOT_READY'; END IF;
  ELSIF p_action='fulfill' THEN
   IF c.state<>'completed' OR p_body->>'state' NOT IN('fulfilled','unclaimed') THEN RAISE EXCEPTION 'CHAMPIONSHIP_FULFILLMENT_NOT_ALLOWED';END IF;
   UPDATE season_championship_fulfillments SET state=p_body->>'state',reason=op_reason,recorded_at=clock_timestamp(),revision=revision+1 WHERE id=f.id;
  ELSIF p_action='cancel' THEN
   IF c.tournament_id IS NOT NULL THEN
    IF EXISTS(SELECT 1 FROM tournaments WHERE id=c.tournament_id AND status='completed') THEN RAISE EXCEPTION 'CHAMPIONSHIP_RESULTS_PENDING_AUTOMATION'; END IF;
    PERFORM cancel_tournament(c.tournament_id);
   END IF;
   UPDATE season_championships SET state='cancelled',automation_reason=CASE WHEN config->>'delivery'='online' THEN 'cancelled' ELSE NULL END WHERE id=c.id;
  ELSE RAISE EXCEPTION 'CHAMPIONSHIP_UNSUPPORTED_OPERATION';END IF;
  UPDATE season_championships SET revision=revision+1,updated_at=clock_timestamp() WHERE id=c.id;
 END IF;
 after_doc=season_championship_overview(p_season,p_actor,p_action<>'respond');
 INSERT INTO season_championship_mutations(operation_id,actor_id,season_id,action,request_hash,response) VALUES(p_operation,p_actor,p_season,p_action,p_hash,after_doc);
 INSERT INTO season_championship_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data) VALUES(p_season,p_operation,p_actor,p_action,op_reason,before_doc,
  jsonb_build_object('event',season_championship_overview(p_season,p_actor,true),'target',p_body->'userId','decision',p_body->'decision','fulfillmentId',p_body->'fulfillmentId','fulfillmentState',p_body->'state',
   'candidate',(SELECT season_championship_candidate_json(x) FROM season_championship_candidates x WHERE championship_id=c.id AND user_id=target),
   'fulfillment',(SELECT to_jsonb(x) FROM season_championship_fulfillments x WHERE id=f.id)));
 RETURN after_doc;
END $$;


-- Called by the authenticated season worker. Each event is serialized with the
-- same season/roster locks as invitation responses and moderator changes.
CREATE FUNCTION season_online_championship_tick(p_id uuid,p_admissions boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE; s seasons%ROWTYPE; t tournaments%ROWTYPE; before_doc jsonb; after_doc jsonb; actor uuid; action_id uuid=gen_random_uuid(); runtime_reason text;
BEGIN
 SELECT s0.* INTO s FROM seasons s0 JOIN season_championships c0 ON c0.season_id=s0.id WHERE c0.id=p_id FOR SHARE OF s0;
 IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('championship-season:'||s.id::text,0));
 SELECT * INTO c FROM season_championships WHERE id=p_id FOR UPDATE;
 IF c.config->>'delivery' IS DISTINCT FROM 'online' OR c.state IN('draft','completed','cancelled') THEN RETURN '{}'::jsonb; END IF;
 actor=c.created_by; before_doc=season_championship_overview(s.id,actor,true);
 SELECT * INTO t FROM tournaments WHERE id=c.tournament_id;
 IF c.outcome_revision IS NOT NULL AND c.outcome_revision<>s.outcome_revision THEN
  UPDATE season_championships SET automation_reason='source_changed',automation_checked_at=now() WHERE id=c.id;
  UPDATE tournaments SET status='paused',paused_at=now(),updated_at=now() WHERE id=c.tournament_id AND status='in_progress';
  RETURN jsonb_build_object('reason','source_changed');
 END IF;
 IF c.tournament_id IS NOT NULL THEN
  IF t.status='cancelled' THEN
   UPDATE season_championships SET state='cancelled',automation_reason='cancelled',revision=revision+1,updated_at=now() WHERE id=c.id;
  ELSIF t.status='completed' AND c.config#>>'{online,resultsMode}'='automatic' THEN
   PERFORM season_online_championship_finish(c.id);
  ELSIF t.status IN('upcoming','registration') THEN
   -- Keep rejected/disabled accounts from making the start fail forever.
   IF EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=t.id AND p.status='registered' AND NOT season_account_eligible(p.user_id)) THEN
    UPDATE season_championships SET automation_reason='entrant_review' WHERE id=c.id;
   ELSIF c.config#>>'{online,startMode}'='scheduled' AND now()>t.tournament_start+make_interval(mins=>(c.config#>>'{online,startGraceMinutes}')::integer) THEN
    PERFORM cancel_tournament(t.id);
    UPDATE season_championships SET state='cancelled',automation_reason='start_delayed',revision=revision+1,updated_at=now() WHERE id=c.id;
   ELSE UPDATE season_championships SET automation_reason=NULL WHERE id=c.id; END IF;
  END IF;
 ELSIF c.config#>>'{online,startMode}'='scheduled' AND season_ms(now())>(c.config->>'eventStartsAtMs')::bigint+(c.config#>>'{online,startGraceMinutes}')::bigint*60000 THEN
  UPDATE season_championships SET state='cancelled',automation_reason=CASE WHEN c.state='published' THEN 'season_unsettled' ELSE 'start_delayed' END,revision=revision+1,updated_at=now() WHERE id=c.id;
 ELSIF NOT p_admissions THEN
  UPDATE season_championships SET automation_reason='admissions_paused' WHERE id=c.id;
 ELSIF c.state='published' AND s.lifecycle IN('finalized','archived') AND season_ms(now())<(c.config->>'rsvpDeadlineMs')::bigint THEN
  PERFORM season_championship_mutate(actor,action_id,s.id,c.revision,'qualify','{"reason":"Automatically qualify eligible finalized season standings"}', 'auto-qualify:'||c.id::text);
  UPDATE season_championships SET automation_reason=NULL WHERE id=c.id;
 ELSIF c.state='published' AND season_ms(now())>=(c.config->>'rsvpDeadlineMs')::bigint THEN
  UPDATE season_championships SET state='cancelled',automation_reason='season_unsettled',revision=revision+1,updated_at=now() WHERE id=c.id;
 ELSIF c.state='inviting' AND season_ms(now())>=(c.config->>'rsvpDeadlineMs')::bigint THEN
  BEGIN
   PERFORM season_online_championship_handoff(c.id);
  EXCEPTION WHEN OTHERS THEN
   runtime_reason=CASE WHEN SQLERRM LIKE 'CHAMPIONSHIP_CONTENT_%' OR SQLERRM LIKE 'CHAMPIONSHIP_ONLINE_REQUIRES_%' OR SQLERRM LIKE 'Tournament content%' THEN 'content_unavailable' ELSE 'service_unavailable' END;
   UPDATE season_championships SET automation_reason=runtime_reason WHERE id=c.id;
   RAISE WARNING 'Online final % handoff deferred: %',c.id,SQLERRM;
  END;
 ELSIF c.state='inviting' THEN
  UPDATE season_championship_candidates SET review='disqualified',invitation='disqualified',review_reason='Account no longer eligible for online final',revision=revision+1
   WHERE championship_id=c.id AND review<>'disqualified' AND NOT season_account_eligible(user_id);
  PERFORM season_championship_reseat(c.id);
  UPDATE season_championships SET automation_reason=NULL WHERE id=c.id;
 END IF;
 UPDATE season_championships SET automation_checked_at=now() WHERE id=c.id;
 after_doc=season_championship_overview(s.id,actor,true);
 IF (before_doc-'serverNowMs') IS DISTINCT FROM (after_doc-'serverNowMs') THEN
  INSERT INTO season_championship_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data)
   VALUES(s.id,gen_random_uuid(),actor,'automation','Online final lifecycle advanced from committed records',before_doc,after_doc);
  IF after_doc->>'state'='cancelled' THEN
   INSERT INTO notifications(user_id,type,title,body,data,action_url)
   SELECT user_id,'system','Online final cancelled','This final could not proceed. Open the season final for its current status.',
    jsonb_build_object('seasonId',s.id,'championshipId',c.id,'titleKey','championship.online.cancelledNotificationTitle','bodyKey','championship.online.cancelledNotificationBody'),'/season/'||s.id
   FROM season_championship_candidates WHERE championship_id=c.id AND invitation IN('accepted','invited','checked_in');
  END IF;
 END IF;
 RETURN jsonb_build_object('state',after_doc->'state','online',after_doc->'online');
END $$;

CREATE FUNCTION season_online_championship_maintenance(p_limit integer DEFAULT 5,p_admissions boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE event record; processed integer=0;
BEGIN
 FOR event IN SELECT id FROM season_championships WHERE config->>'delivery'='online' AND state NOT IN('draft','completed','cancelled')
  ORDER BY automation_checked_at NULLS FIRST,created_at LIMIT least(greatest(p_limit,1),10) LOOP
  BEGIN
   PERFORM season_online_championship_tick(event.id,p_admissions); processed=processed+1;
  EXCEPTION WHEN OTHERS THEN
   UPDATE season_championships SET automation_checked_at=now(),automation_reason='service_unavailable' WHERE id=event.id AND state NOT IN('completed','cancelled');
   RAISE WARNING 'Online final % maintenance deferred: %',event.id,SQLERRM;
  END;
 END LOOP;
 RETURN jsonb_build_object('processed',processed);
END $$;
