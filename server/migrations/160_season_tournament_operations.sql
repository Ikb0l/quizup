-- New season finals freeze the same schedule, attendance and publication policy
-- as standalone tournaments. Published legacy finals keep their original rules.
CREATE FUNCTION season_championship_calendar(p jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE e tournaments%ROWTYPE; policy jsonb; plan jsonb; size integer=8; o jsonb=p->'online';
BEGIN
 IF p->>'delivery' IS DISTINCT FROM 'online' OR NOT(o ? 'operationsPolicy') THEN RETURN NULL; END IF;
 policy=tournament_operations_policy(o->'operationsPolicy');
 IF policy->>'timezone' IS DISTINCT FROM p->>'timezone' THEN RAISE EXCEPTION 'CHAMPIONSHIP_SCHEDULE_TIMEZONE_MISMATCH'; END IF;
 IF policy->>'publication' IS DISTINCT FROM (CASE WHEN o->>'resultsMode'='review' THEN 'manual' ELSE 'automatic' END) THEN RAISE EXCEPTION 'CHAMPIONSHIP_PUBLICATION_POLICY_MISMATCH'; END IF;
 WHILE size<(p->>'capacity')::integer LOOP size=size*2; END LOOP;
 e.bracket_size=size; e.format=o->>'format'; e.question_count=(o->>'questionCount')::integer; e.time_per_question_ms=(o->>'timePerQuestionMs')::integer;
 e.tournament_start=to_timestamp((p->>'eventStartsAtMs')::numeric/1000); e.overtime_enabled=true; e.grand_final_reset=(o->>'grandFinalReset')::boolean;
 e.best_of_by_round=jsonb_build_object('early',(o->>'earlyBestOf')::integer,'semifinal',(o->>'semifinalBestOf')::integer,'final',(o->>'finalBestOf')::integer);
 plan=tournament_operations_calendar_plan(e,policy);
 IF policy->>'mode'='multi_day' AND (plan#>>'{windows,0,opensAt}')::timestamptz IS DISTINCT FROM e.tournament_start THEN
  RAISE EXCEPTION 'Schedule the championship start inside its daily playing hours with enough time for the first round';
 END IF;
 IF p->>'eventEndsAtMs' IS NOT NULL AND to_timestamp((p->>'eventEndsAtMs')::numeric/1000)<(SELECT max((w->>'closesAt')::timestamptz) FROM jsonb_array_elements(plan->'windows') w) THEN
  RAISE EXCEPTION 'Championship end must cover every scheduled round; extend it or leave it open';
 END IF;
 RETURN plan;
END $$;
ALTER FUNCTION season_championship_validate_config(jsonb) RENAME TO season_championship_validate_legacy_config;
CREATE FUNCTION season_championship_validate_config(p jsonb) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM season_championship_validate_legacy_config(CASE WHEN p->>'delivery'='online' THEN p#-'{online,operationsPolicy}' ELSE p END);
 PERFORM season_championship_calendar(p);
END $$;


CREATE OR REPLACE FUNCTION season_online_championship_handoff(p_id uuid) RETURNS uuid LANGUAGE plpgsql AS $$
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
  'minParticipants',(settings->>'minParticipants')::integer,'cutoffAt',c.frozen_at,
  'checkInDeadline',to_timestamp((c.config->>'rsvpDeadlineMs')::numeric/1000),'snapshotSemantics','finalized_season_outcome',
  'tieOrder','rating_desc,qualifying_games_desc,distinct_opponents_desc,rated_games_desc,user_id_asc','startMode',settings->'startMode','resultsMode',settings->'resultsMode');
 SELECT coalesce(jsonb_agg(CASE WHEN i=(rounds-1)*2 THEN (settings->>'finalBestOf')::integer WHEN i=(rounds-1)*2-1 THEN (settings->>'semifinalBestOf')::integer ELSE (settings->>'earlyBestOf')::integer END ORDER BY i),'[]'::jsonb)
 INTO losers FROM generate_series(1,CASE WHEN settings->>'format'='double_elimination' THEN (rounds-1)*2 ELSE 0 END) i;
 SELECT jsonb_build_object('opening',(settings->>'earlyBestOf')::integer,'winners',jsonb_agg(CASE WHEN i=rounds THEN (settings->>'finalBestOf')::integer WHEN i=rounds-1 THEN (settings->>'semifinalBestOf')::integer ELSE (settings->>'earlyBestOf')::integer END ORDER BY i),
  'losers',losers,'grand_final',(settings->>'finalBestOf')::integer,'default',(settings->>'earlyBestOf')::integer)
 INTO bestof FROM generate_series(1,rounds) i;
 INSERT INTO tournaments(name,description,format,bracket_size,category,min_mmr,max_mmr,question_count,time_per_question_ms,registration_start,registration_end,tournament_start,
  total_rounds,rewards,allow_spectators,created_by,question_pool_ids,seeding_mode,best_of_by_round,grand_final_reset,bot_policy,progression_eligible,
  rating_source,rating_topic,eligibility_mode,qualification_rules,match_rating_mode,overtime_enabled,placement_reward_policy,status,operations_policy)
 VALUES(c.config#>>'{title,en}',c.config#>>'{description,en}',settings->>'format',size,topic,0,10000,(settings->>'questionCount')::integer,(settings->>'timePerQuestionMs')::integer,
  c.frozen_at,to_timestamp((c.config->>'rsvpDeadlineMs')::numeric/1000),to_timestamp((c.config->>'eventStartsAtMs')::numeric/1000),rounds,'{}',(settings->>'allowSpectators')::boolean,c.created_by,pool,
  'mmr',bestof,(settings->>'grandFinalReset')::boolean,'{"enabled":false,"fillOnStart":false,"replaceMissingBeforeMatch":false}',false,
  'topic',topic,'top_n',qrules,'unrated',true,'progression','upcoming',settings->'operationsPolicy') RETURNING id INTO tid;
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

CREATE OR REPLACE FUNCTION season_championship_overview(p_season uuid,p_user uuid,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb; c season_championships%ROWTYPE; t tournaments%ROWTYPE; stage text; reason text; entrants integer;
BEGIN
 result=season_championship_base_overview(p_season,p_user,p_admin);
 SELECT * INTO c FROM season_championships WHERE season_id=p_season AND(p_admin OR state<>'draft');
 IF c.config->>'delivery' IS DISTINCT FROM 'online' THEN RETURN result; END IF;
 IF NOT p_admin THEN result=result#-'{config,online,questionPoolIds}'#-'{config,online,topicKey}'; END IF;
 SELECT * INTO t FROM tournaments WHERE id=c.tournament_id;
 SELECT count(*) INTO entrants FROM season_championship_candidates WHERE championship_id=c.id AND review='verified' AND invitation IN('accepted','checked_in');
 reason=c.automation_reason;
 IF c.state NOT IN('completed','cancelled') AND c.outcome_revision IS NOT NULL AND c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=c.season_id) THEN reason='source_changed'; END IF;
 stage=CASE WHEN c.state='cancelled' OR t.status='cancelled' THEN 'cancelled' WHEN c.state='completed' THEN 'completed'
  WHEN reason IS NOT NULL THEN 'attention' WHEN t.status='paused' THEN 'paused' WHEN EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=t.id AND enabled AND publication_state='provisional') THEN 'results_review' WHEN t.status='in_progress' THEN 'playing'
  WHEN t.status='completed' AND c.config#>>'{online,resultsMode}'='review' THEN 'results_review' WHEN t.status='completed' THEN 'playing'
  WHEN c.tournament_id IS NOT NULL AND c.config#>>'{online,startMode}'='manual' THEN 'awaiting_start' WHEN c.tournament_id IS NOT NULL THEN 'scheduled' WHEN c.state='inviting' THEN 'inviting' ELSE 'waiting_for_season' END;
 RETURN result||jsonb_build_object('online',jsonb_build_object('tournamentId',c.tournament_id,'status',stage,'tournamentStatus',t.status,
  'calendar',CASE WHEN p_admin AND c.tournament_id IS NULL THEN season_championship_calendar(c.config) END,'entrants',entrants,'minimumEntrants',(c.config#>>'{online,minParticipants}')::integer,'reason',reason));
END $$;

CREATE OR REPLACE FUNCTION season_online_championship_tick(p_id uuid,p_admissions boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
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
  ELSIF t.status='completed' AND (c.config#>>'{online,resultsMode}'='automatic' OR EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=t.id AND enabled AND publication_state='published')) THEN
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

CREATE OR REPLACE FUNCTION season_online_championship_finish(p_id uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE; t tournaments%ROWTYPE; n integer;
BEGIN
 SELECT * INTO c FROM season_championships WHERE id=p_id FOR UPDATE;
 IF c.state='completed' THEN RETURN true; END IF;
 SELECT * INTO t FROM tournaments WHERE id=c.tournament_id FOR SHARE;
 IF c.state<>'check_in' OR t.status IS DISTINCT FROM 'completed' OR t.finalization_completed_at IS NULL THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=t.id AND enabled AND publication_state<>'published') THEN RETURN false; END IF;
 IF c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=c.season_id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_SOURCE_CHANGED'; END IF;
 -- A never-played bracket must not create a champion or prize claims.
 IF t.winner_id IS NULL OR NOT EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=t.id AND p.user_id=t.winner_id AND p.status='winner'
   AND season_account_eligible(p.user_id) AND EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id AND p.id IN(m.player1_participant_id,m.player2_participant_id)
    AND m.status='completed' AND m.started_at IS NOT NULL AND m.series_game_count>0 AND m.forfeit_reason IS NULL)) THEN
  UPDATE season_championships SET state='cancelled',automation_reason='no_winner',revision=revision+1,updated_at=now() WHERE id=c.id; RETURN true;
 END IF;
 INSERT INTO season_championship_results(championship_id,user_id,place,note)
 SELECT c.id,p.user_id,p.final_placement,NULL FROM tournament_participants p JOIN season_championship_candidates a ON a.championship_id=c.id AND a.user_id=p.user_id
 WHERE p.tournament_id=t.id AND p.final_placement IS NOT NULL AND p.status NOT IN('disqualified','forfeited') AND a.review='verified'
  AND a.invitation='accepted' AND season_account_eligible(p.user_id)
  AND EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id AND p.id IN(m.player1_participant_id,m.player2_participant_id)
   AND m.status='completed' AND m.started_at IS NOT NULL AND m.series_game_count>0 AND m.forfeit_reason IS NULL);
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

CREATE OR REPLACE FUNCTION tournament_replay_impact(p_event uuid,p_match uuid,p_scope text,p_start timestamptz DEFAULT NULL,p_end timestamptz DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; affected uuid[]; body jsonb; allowed boolean=true; issue text; calendar jsonb; e tournaments%ROWTYPE; available integer; required integer; category_size integer; used integer; cost integer; content jsonb;
BEGIN
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=p_match AND tournament_id=p_event;
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=p_event AND enabled;
 IF p_scope NOT IN('recover','last_game','series','cascade') THEN RAISE EXCEPTION 'Unknown replay scope'; END IF;
 WITH RECURSIVE descendants(id) AS (SELECT p_match UNION SELECT d.target_id FROM tournament_match_dependencies d JOIN descendants a ON a.id=d.source_id)
 SELECT array_agg(id ORDER BY id) INTO affected FROM descendants;
 IF p_scope='recover' THEN
  affected=ARRAY[p_match];
  IF m.status NOT IN('in_progress','ready','tiebreak_pending') THEN allowed=false; issue='Only an unfinished attempt can be recovered'; END IF;
 ELSIF p_scope='last_game' AND NOT EXISTS(SELECT 1 FROM tournament_game_attempts a WHERE a.match_id=p_match AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id)) THEN
  allowed=false; issue='No immutable accepted game is available to replay';
 END IF;
 IF p_scope IN('last_game','series') AND EXISTS(SELECT 1 FROM tournament_matches WHERE id=ANY(affected) AND id<>p_match AND (status='in_progress' OR series_game_count>0)) THEN
  allowed=false; issue='A later match has started; choose the downstream correction scope';
 END IF;
 IF m.player1_participant_id IS NULL OR m.player2_participant_id IS NULL THEN allowed=false;issue='A replay requires both assigned participants'; END IF;
 IF EXISTS(SELECT 1 FROM tournaments WHERE id=p_event AND status NOT IN('in_progress','paused','completed')) THEN allowed=false;issue='Tournament is not running or completed'; END IF;
 SELECT * INTO e FROM tournaments WHERE id=p_event;
 IF e.status='completed' AND(e.finalization_completed_at IS NULL OR o.publication_version=0) THEN
  allowed=false;issue='Original reward settlement and publication must finish before replaying; retry finalization first.';
 END IF;
 SELECT count(*) INTO used FROM tournament_attempt_supersessions s JOIN tournament_game_attempts a ON a.id=s.attempt_id WHERE a.match_id=p_match;
 SELECT used+count(*) INTO used FROM tournament_operation_receipts WHERE tournament_id=p_event AND action='replay' AND before_data->>'matchId'=p_match::text AND before_data->>'scope'='recover';
 cost=CASE WHEN p_scope IN('recover','last_game') THEN 1 ELSE greatest(1,(SELECT count(*)::integer FROM tournament_game_attempts a WHERE a.match_id=p_match AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id))) END;
 IF EXISTS(SELECT 1 FROM tournament_participants WHERE id IN(m.player1_participant_id,m.player2_participant_id) AND status IN('disqualified','forfeited')) THEN
  allowed=false;issue='A removed participant cannot replay; their departure remains in force';
 END IF;
 required=(e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END)*CASE WHEN p_scope IN('series','cascade') THEN m.best_of ELSE greatest(1,m.best_of-m.series_wins_player1-m.series_wins_player2+CASE WHEN p_scope='last_game' THEN 1 ELSE 0 END) END;
 IF e.content_frozen_at IS NOT NULL THEN
  SELECT count(DISTINCT question_selection_key(q.content)) INTO available FROM tournament_question_snapshots q
   WHERE q.tournament_id=p_event AND NOT EXISTS(SELECT 1 FROM tournament_question_exposures x JOIN tournament_participants p ON p.user_id=x.user_id AND p.tournament_id=x.tournament_id
    WHERE x.tournament_id=p_event AND p.id IN(m.player1_participant_id,m.player2_participant_id) AND x.selection_key=question_selection_key(q.content));
  SELECT coalesce(max(n),0) INTO category_size FROM(SELECT count(DISTINCT question_selection_key(q.content)) n FROM tournament_question_snapshots q
   WHERE q.tournament_id=p_event AND NOT EXISTS(SELECT 1 FROM tournament_question_exposures x JOIN tournament_participants p ON p.user_id=x.user_id AND p.tournament_id=x.tournament_id
    WHERE x.tournament_id=p_event AND p.id IN(m.player1_participant_id,m.player2_participant_id) AND x.selection_key=question_selection_key(q.content)) GROUP BY q.category) sizes;
  IF available<required OR category_size<e.question_count+(CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END) THEN allowed=false;issue='The frozen question bank cannot cover fresh games for both players. Review content availability before replaying.'; END IF;
 END IF;
 IF p_start IS NOT NULL OR p_end IS NOT NULL THEN
  calendar=tournament_operations_replay_calendar(p_event,p_match,affected,p_start,p_end);
 END IF;
 content=jsonb_build_object('freshQuestions',available,'requiredQuestions',required,'frozen',e.content_frozen_at IS NOT NULL);
 IF EXISTS(SELECT 1 FROM season_championships WHERE tournament_id=p_event AND (state='completed' OR e.status='completed' OR o.publication_version>0)) THEN
  allowed=false; issue='Published championship results are permanent. Resolve appeals and replays before publishing medals and prizes.';
 END IF;
 body=jsonb_build_object('tournamentId',p_event,'matchId',p_match,'scope',p_scope,'revision',o.revision,'allowed',allowed,'issue',issue,
  'publicationVersion',o.publication_version,'schedule',calendar,'content',content,
  'replayReserve',jsonb_build_object('reserved',(o.policy->>'replayBudget')::integer,'used',used,'requested',cost,'exceeded',used+cost>(o.policy->>'replayBudget')::integer),
  'matches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'revision',operations_revision,'status',status,'roundNumber',round_number,'bracketType',bracket_type,
   'matchNumber',match_number,'runtimeId',nakama_match_id,'ordinal',series_game_count,'generation',attempt_generation,
   'player1ParticipantId',player1_participant_id,'player2ParticipantId',player2_participant_id,'wins1',series_wins_player1,'wins2',series_wins_player2) ORDER BY bracket_type,round_number,match_number) FROM tournament_matches WHERE id=ANY(affected)),'[]'),
  'participants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'score',total_score,'played',matches_played,'won',matches_won,'placement',final_placement) ORDER BY id) FROM tournament_participants WHERE tournament_id=p_event),'[]'),
  'attempts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'matchId',a.match_id,'ordinal',a.ordinal) ORDER BY a.match_id,a.ordinal) FROM tournament_game_attempts a WHERE a.match_id=ANY(affected) AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id)),'[]'),
  'rewardClaims',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM tournament_reward_claims c WHERE c.tournament_id=p_event),'[]'));
 RETURN body||jsonb_build_object('impactHash',encode(digest(body::text,'sha256'),'hex'));
END $$;

CREATE OR REPLACE FUNCTION guard_season_final_tournament() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE;
BEGIN
 SELECT * INTO c FROM season_championships WHERE tournament_id=OLD.id;
 IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END IF;
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CHAMPIONSHIP_LINKED_TOURNAMENT_IMMUTABLE'; END IF;
 IF ROW(NEW.name,NEW.description,NEW.format,NEW.bracket_size,NEW.category,NEW.question_count,NEW.time_per_question_ms,NEW.registration_start,NEW.registration_end,NEW.tournament_start,
  NEW.qualification_rules,NEW.eligibility_mode,NEW.rating_source,NEW.rating_topic,NEW.match_rating_mode,NEW.rewards,NEW.placement_reward_policy,NEW.bot_policy,NEW.seeding_mode,NEW.best_of_by_round,NEW.question_pool_ids,NEW.overtime_enabled,NEW.allow_spectators,NEW.grand_final_reset,NEW.progression_eligible)
 IS DISTINCT FROM ROW(OLD.name,OLD.description,OLD.format,OLD.bracket_size,OLD.category,OLD.question_count,OLD.time_per_question_ms,OLD.registration_start,OLD.registration_end,OLD.tournament_start,
  OLD.qualification_rules,OLD.eligibility_mode,OLD.rating_source,OLD.rating_topic,OLD.match_rating_mode,OLD.rewards,OLD.placement_reward_policy,OLD.bot_policy,OLD.seeding_mode,OLD.best_of_by_round,OLD.question_pool_ids,OLD.overtime_enabled,OLD.allow_spectators,OLD.grand_final_reset,OLD.progression_eligible) THEN
  RAISE EXCEPTION 'CHAMPIONSHIP_LINKED_TOURNAMENT_CONFIG_FROZEN'; END IF;
 IF NEW.status='in_progress' AND OLD.status<>'in_progress' THEN
  IF c.state<>'check_in' OR c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=c.season_id)
   OR c.automation_reason IS NOT NULL THEN RAISE EXCEPTION 'CHAMPIONSHIP_TOURNAMENT_ON_HOLD'; END IF;
  IF NEW.tournament_start>now() THEN RAISE EXCEPTION 'CHAMPIONSHIP_SCHEDULED_START_NOT_REACHED'; END IF;
  IF OLD.status IN('registration','upcoming') AND (SELECT count(*) FROM tournament_participants WHERE tournament_id=NEW.id AND status IN('registered','active'))<(c.config#>>'{online,minParticipants}')::integer THEN RAISE EXCEPTION 'CHAMPIONSHIP_MINIMUM_ENTRANTS_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=NEW.id AND p.status IN('registered','active') AND NOT season_account_eligible(p.user_id)) THEN
   RAISE EXCEPTION 'CHAMPIONSHIP_ENTRANT_REVIEW_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
