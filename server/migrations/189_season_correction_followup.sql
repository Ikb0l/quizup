-- Preserve frozen qualification and explicitly review a corrected source before
-- importing an already completed final. Historical results are never rewritten.
ALTER TABLE season_championships ADD COLUMN reviewed_source_revision bigint CHECK(reviewed_source_revision>0);

CREATE OR REPLACE FUNCTION season_championship_overview(p_season uuid,p_user uuid,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb;c season_championships%ROWTYPE;s seasons%ROWTYPE;ready boolean=false;
BEGIN
 PERFORM season_require_visible(p_season);
 result=season_championship_overview_before_removal(p_season,p_user,p_admin);
 SELECT * INTO c FROM season_championships WHERE season_id=p_season;
 IF c.state IN('completed','cancelled') AND result->'cutoff'<>'null'::jsonb THEN
  result=jsonb_set(result,'{cutoff,sourceChanged}','false');
 END IF;
 IF p_admin THEN
  SELECT * INTO s FROM seasons WHERE id=p_season;
  ready=c.state='check_in' AND c.config->>'delivery'='online' AND c.outcome_revision<>s.outcome_revision
   AND s.lifecycle IN('finalized','archived') AND s.cancellation_reason IS NULL
   AND EXISTS(SELECT 1 FROM tournaments WHERE id=c.tournament_id AND status='completed' AND finalization_completed_at IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=c.tournament_id AND enabled AND publication_state<>'published');
  result=result||jsonb_build_object('sourceReview',jsonb_build_object('currentOutcomeRevision',s.outcome_revision,'canPublishFrozenResults',coalesce(ready,false)));
 END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION season_championship_mutate(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_action text,p_body jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE;s seasons%ROWTYPE;t tournaments%ROWTYPE;saved season_championship_mutations%ROWTYPE;before_doc jsonb;after_doc jsonb;op_reason text;
BEGIN
 PERFORM season_require_visible(p_season);
 IF p_action NOT IN('publish_frozen_results','cancel') THEN
  RETURN season_championship_mutate_before_removal(p_actor,p_operation,p_season,p_expected,p_action,p_body,p_hash);
 END IF;
 IF p_actor IS NULL OR p_operation IS NULL OR p_hash IS NULL OR p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_OPERATION';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('championship:'||p_operation::text,0));
 SELECT * INTO saved FROM season_championship_mutations WHERE operation_id=p_operation;
 IF FOUND THEN
  IF saved.actor_id<>p_actor OR saved.season_id<>p_season OR saved.action<>p_action OR saved.request_hash<>p_hash THEN RAISE EXCEPTION 'CHAMPIONSHIP_OPERATION_CONFLICT';END IF;
  RETURN saved.response;
 END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_SEASON_NOT_FOUND';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('championship-season:'||p_season::text,0));
 SELECT * INTO c FROM season_championships WHERE season_id=p_season FOR UPDATE;
 SELECT * INTO t FROM tournaments WHERE id=c.tournament_id FOR SHARE;
 IF p_action='cancel' AND t.status IS DISTINCT FROM 'completed' THEN
  RETURN season_championship_mutate_before_removal(p_actor,p_operation,p_season,p_expected,p_action,p_body,p_hash);
 END IF;
 IF c.id IS NULL THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_CONFIGURED';END IF;
 IF c.state IN('completed','cancelled') THEN RAISE EXCEPTION 'CHAMPIONSHIP_TERMINAL';END IF;
 IF c.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
 IF c.state<>'check_in' OR c.config->>'delivery' IS DISTINCT FROM 'online' OR t.status IS DISTINCT FROM 'completed'
  OR c.outcome_revision IS NOT DISTINCT FROM s.outcome_revision THEN RAISE EXCEPTION 'CHAMPIONSHIP_SOURCE_REVIEW_NOT_ALLOWED';END IF;
 op_reason=trim(coalesce(p_body->>'reason',''));
 IF length(op_reason)<5 OR length(op_reason)>1000 OR op_reason~'[<>[:cntrl:]]' THEN RAISE EXCEPTION 'CHAMPIONSHIP_REASON_REQUIRED';END IF;
 before_doc=season_championship_overview(p_season,p_actor,true);
 IF p_action='publish_frozen_results' THEN
  IF jsonb_typeof(p_body->'expectedSourceRevision') IS DISTINCT FROM 'number'
   OR (p_body->>'expectedSourceRevision')::numeric IS DISTINCT FROM s.outcome_revision::numeric THEN RAISE EXCEPTION 'CHAMPIONSHIP_SOURCE_REVISION_CONFLICT';END IF;
  IF s.lifecycle NOT IN('finalized','archived') OR s.cancellation_reason IS NOT NULL THEN RAISE EXCEPTION 'CHAMPIONSHIP_FINAL_SEASON_REQUIRED';END IF;
  UPDATE season_championships SET reviewed_source_revision=s.outcome_revision WHERE id=c.id;
  IF NOT season_online_championship_finish(c.id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_RESULTS_NOT_READY';END IF;
 ELSE
  -- The linked tournament is already a permanent record. Cancel only its
  -- unpublished championship awards, without cancelling or modifying games.
  UPDATE season_championships SET state='cancelled',automation_reason='cancelled',revision=revision+1,updated_at=clock_timestamp() WHERE id=c.id;
 END IF;
 after_doc=season_championship_overview(p_season,p_actor,true);
 INSERT INTO season_championship_mutations(operation_id,actor_id,season_id,action,request_hash,response) VALUES(p_operation,p_actor,p_season,p_action,p_hash,after_doc);
 INSERT INTO season_championship_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data)
 VALUES(p_season,p_operation,p_actor,p_action,op_reason,before_doc,jsonb_build_object('event',after_doc,'frozenOutcomeRevision',c.outcome_revision,'reviewedOutcomeRevision',s.outcome_revision));
 RETURN after_doc;
END $$;

CREATE OR REPLACE FUNCTION season_correction_preview_before_removal(p_season uuid,p_expected bigint,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;new_id uuid=gen_random_uuid();affected integer;added integer;revoked integer;result jsonb;previous_entitlements uuid[];
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected OR s.lifecycle NOT IN('finalized','archived') OR s.outcome_revision=0 OR s.cancellation_reason IS NOT NULL THEN RAISE EXCEPTION 'SEASON_FINAL_REVISION_REQUIRED';END IF;
 SELECT coalesce(array_agg(id),'{}'::uuid[]) INTO previous_entitlements FROM season_reward_entitlements WHERE season_id=s.id AND state<>'revoked';
 -- Compute through the production replay/finalizer in a rolled-back subtransaction.
 -- The preview commits only its bounded diff and never changes ownership.
 BEGIN
  PERFORM season_rebuild(s.id);PERFORM season_finalize(s.id,p_reason);
  WITH previous AS(SELECT * FROM season_outcomes WHERE season_id=s.id AND revision=s.outcome_revision),
   current AS(SELECT * FROM season_outcomes WHERE season_id=s.id AND revision=s.outcome_revision+1)
  SELECT count(*) INTO affected FROM current n FULL JOIN previous o USING(user_id)
  WHERE ROW(n.place,n.rating,n.earned_peak_rating,n.games_played,n.rated_games,n.qualifying_games,n.distinct_opponents,n.eligibility,n.qualified)
   IS DISTINCT FROM ROW(o.place,o.rating,o.earned_peak_rating,o.games_played,o.rated_games,o.qualifying_games,o.distinct_opponents,o.eligibility,o.qualified);
  SELECT count(*) INTO added FROM season_reward_entitlements WHERE season_id=s.id AND state<>'revoked' AND NOT(id=ANY(previous_entitlements));
  SELECT count(*) INTO revoked FROM season_reward_entitlements WHERE season_id=s.id AND state='revoked' AND id=ANY(previous_entitlements);
  RAISE EXCEPTION USING ERRCODE='ZS001',MESSAGE='rollback_correction_preview';
 EXCEPTION WHEN SQLSTATE 'ZS001' THEN NULL;END;
 result=jsonb_build_object('kind','correction','previewId',new_id,'revision',s.revision,'affectedPlayers',affected,'grantsAdded',added,'grantsRevoked',revoked,'expiresAtMs',season_ms(clock_timestamp()+interval '15 minutes'));
 INSERT INTO season_previews(id,season_id,revision,rules_hash,dependency_hash,document) VALUES(new_id,s.id,s.revision,season_hash(season_rules(s.id)),season_hash(jsonb_build_object('evidence',s.evidence_revision,'revision',s.revision)),result);
 RETURN result-'kind';
END $$;

CREATE OR REPLACE FUNCTION season_online_championship_finish(p_id uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE; t tournaments%ROWTYPE; n integer; source_revision bigint;
BEGIN
 -- Lock source before event, in the same order as correction and operator writes.
 SELECT s.outcome_revision INTO source_revision FROM seasons s JOIN season_championships c0 ON c0.season_id=s.id WHERE c0.id=p_id FOR SHARE OF s;
 SELECT * INTO c FROM season_championships WHERE id=p_id FOR UPDATE;
 IF c.state='completed' THEN RETURN true; END IF;
 SELECT * INTO t FROM tournaments WHERE id=c.tournament_id FOR SHARE;
 IF c.state<>'check_in' OR t.status IS DISTINCT FROM 'completed' OR t.finalization_completed_at IS NULL THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=t.id AND enabled AND publication_state<>'published') THEN RETURN false; END IF;
 IF c.outcome_revision<>source_revision AND c.reviewed_source_revision IS DISTINCT FROM source_revision THEN RAISE EXCEPTION 'CHAMPIONSHIP_SOURCE_CHANGED'; END IF;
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

