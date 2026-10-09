-- Protect every published final setting and expose only public event details.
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
  WHEN reason IS NOT NULL THEN 'attention' WHEN t.status='paused' THEN 'paused' WHEN t.status='in_progress' THEN 'playing'
  WHEN t.status='completed' AND c.config#>>'{online,resultsMode}'='review' THEN 'results_review' WHEN t.status='completed' THEN 'playing'
  WHEN c.tournament_id IS NOT NULL AND c.config#>>'{online,startMode}'='manual' THEN 'awaiting_start' WHEN c.tournament_id IS NOT NULL THEN 'scheduled' WHEN c.state='inviting' THEN 'inviting' ELSE 'waiting_for_season' END;
 RETURN result||jsonb_build_object('online',jsonb_build_object('tournamentId',c.tournament_id,'status',stage,'tournamentStatus',t.status,
  'entrants',entrants,'minimumEntrants',(c.config#>>'{online,minParticipants}')::integer,'reason',reason));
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
  IF (SELECT count(*) FROM tournament_participants WHERE tournament_id=NEW.id AND status IN('registered','active'))<(c.config#>>'{online,minParticipants}')::integer THEN RAISE EXCEPTION 'CHAMPIONSHIP_MINIMUM_ENTRANTS_REQUIRED'; END IF;
  IF EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=NEW.id AND p.status IN('registered','active') AND NOT season_account_eligible(p.user_id)) THEN
   RAISE EXCEPTION 'CHAMPIONSHIP_ENTRANT_REVIEW_REQUIRED'; END IF;
 END IF;
 RETURN NEW;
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

CREATE OR REPLACE FUNCTION season_online_championship_finish(p_id uuid) RETURNS boolean LANGUAGE plpgsql AS $$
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
  UPDATE season_championships SET state='cancelled',automation_reason='no_winner',revision=revision+1,updated_at=now() WHERE id=c.id; RETURN true;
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

-- Keep shared season places. Highlight only the deterministic event cutoff, and
-- use the actual frozen roster once invitations are issued.
ALTER FUNCTION season_board(uuid,uuid,uuid,integer,integer,boolean) RENAME TO season_base_board;
CREATE FUNCTION season_board(p_season uuid,p_user uuid,p_snapshot uuid DEFAULT NULL,p_offset integer DEFAULT 0,p_limit integer DEFAULT 30,p_nearby boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb; c season_championships%ROWTYPE; selected jsonb; selection text; cap integer;
BEGIN
 result=season_base_board(p_season,p_user,p_snapshot,p_offset,p_limit,p_nearby);
 SELECT * INTO c FROM season_championships WHERE season_id=p_season AND state NOT IN('draft','cancelled');
 IF NOT FOUND OR (c.outcome_revision IS NOT NULL AND c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=p_season)) OR (result->>'refreshRequired')::boolean THEN RETURN result; END IF;
 cap=(c.config->>'capacity')::integer;
 IF c.frozen_at IS NOT NULL THEN
  selection='frozen';
  SELECT coalesce(jsonb_object_agg(user_id::text,qualification_order),'{}') INTO selected FROM season_championship_candidates
   WHERE championship_id=c.id AND review<>'disqualified' AND invitation IN('review_pending','invited','accepted','checked_in');
 ELSIF (result->>'final')::boolean THEN
  selection='provisional';
  SELECT coalesce(jsonb_object_agg(user_id::text,ord),'{}') INTO selected FROM (
   SELECT user_id,row_number() OVER(ORDER BY rating DESC,qualifying_games DESC,distinct_opponents DESC,rated_games DESC,user_id) ord
   FROM season_outcomes WHERE season_id=p_season AND revision=(SELECT outcome_revision FROM seasons WHERE id=p_season)
    AND qualified AND eligibility='eligible' AND season_account_eligible(user_id)
  ) ordered WHERE ord<=cap;
 ELSE
  selection='provisional';
  SELECT coalesce(jsonb_object_agg(user_id::text,ord),'{}') INTO selected FROM (
   SELECT user_id,row_number() OVER(ORDER BY (row_data->>'rating')::integer DESC,(row_data->>'qualifyingGames')::integer DESC,
    (row_data->>'distinctOpponents')::integer DESC,(row_data->>'ratedGames')::integer DESC,user_id) ord
   FROM season_board_rows WHERE snapshot_id=(result->>'snapshotId')::uuid AND season_account_eligible(user_id)
  ) ordered WHERE ord<=cap;
 END IF;
 result=jsonb_set(result,'{rows}',coalesce((SELECT jsonb_agg(row||jsonb_build_object(
  'championshipOrder',selected->(row->>'userId'),'championshipSelection',CASE WHEN selected ? (row->>'userId') THEN selection END,
  'championshipTier',CASE WHEN selected ? (row->>'userId') THEN CASE WHEN (selected->>(row->>'userId'))::integer<=8 THEN 'top8' WHEN (selected->>(row->>'userId'))::integer<=32 THEN 'top32' ELSE 'selected' END END) ORDER BY i)
  FROM jsonb_array_elements(result->'rows') WITH ORDINALITY item(row,i)),'[]'));
 RETURN result;
END $$;
