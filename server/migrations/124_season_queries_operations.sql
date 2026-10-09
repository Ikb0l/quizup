CREATE FUNCTION season_entry_json(p_entry season_entries,p_place integer DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('userId',p_entry.user_id,'displayName','Player','avatarUrl','','place',p_place,'rating',p_entry.rating,
 'earnedPeakRating',p_entry.earned_peak_rating,'gamesPlayed',p_entry.games_played,'ratedGames',p_entry.rated_games,
 'qualifyingGames',p_entry.qualifying_games,'distinctOpponents',p_entry.distinct_opponents,'eligibility',p_entry.eligibility,
 'qualified',p_entry.qualified_at IS NOT NULL,'revision',p_entry.revision)
$$;
CREATE FUNCTION season_summary(p_season uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',s.id,'seasonId',s.id,'schemaVersion',s.schema_version,'seasonNumber',s.season_number,'name',r.rules->'name',
 'state',s.lifecycle,'revision',s.revision,'rulesRevision',s.rules_revision,'presentationRevision',s.presentation_revision,'rulesHash',r.rules_hash,
 'admissionsPaused',s.admissions_paused,'scheduledStartsAtMs',season_ms(s.start_date),'actualStartsAtMs',season_ms(s.actual_starts_at),
 'endsAtMs',season_ms(s.end_date),'settlesByMs',season_ms(s.settles_by),'timezone',r.rules->>'timezone','scope',r.rules->>'scope','topicId',r.rules->'topicId',
 'participants',(SELECT count(*) FROM season_entries WHERE season_id=s.id),'qualifiedPlayers',(SELECT count(*) FROM season_entries WHERE season_id=s.id AND eligibility='eligible' AND qualified_at IS NOT NULL),
 'pendingResults',(SELECT count(*) FROM season_result_sources WHERE season_id=s.id AND status IN('pending','review')),
 'openCases',(SELECT count(*) FROM season_cases WHERE season_id=s.id AND state='open'),'delivery',season_delivery_state(s.id),'outcomeRevision',s.outcome_revision,'cancellationReason',s.cancellation_reason)
 FROM seasons s JOIN season_rule_revisions r ON r.season_id=s.id AND r.revision=s.rules_revision WHERE s.id=p_season AND s.schema_version=1
$$;
CREATE FUNCTION season_metrics(p_season uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 WITH admissions AS(SELECT count(*) n,count(*) FILTER(WHERE status NOT IN('applied','excluded','cancelled')) unresolved FROM season_match_admissions WHERE season_id=p_season),
 sources AS(SELECT count(*) n,count(*) FILTER(WHERE status='applied') applied,count(*) FILTER(WHERE status='pending') pending,count(*) FILTER(WHERE status='review') review,min(accepted_at) FILTER(WHERE status IN('pending','review')) oldest FROM season_result_sources WHERE season_id=p_season),
 grants AS(SELECT count(*) n,count(*) FILTER(WHERE state='granted') granted,count(*) FILTER(WHERE state='revoked') revoked FROM season_reward_entitlements WHERE season_id=p_season),
 checks AS(SELECT count(*) n FROM season_result_sources src WHERE season_id=p_season AND status='applied' AND (SELECT count(*) FROM season_rating_ledger WHERE source_id=src.id AND projection_revision=(SELECT max(projection_revision) FROM season_rating_ledger WHERE source_id=src.id))<>2),
 cases AS(SELECT count(*) n FROM season_cases WHERE season_id=p_season AND state='open')
 SELECT jsonb_build_object('admissions',a.n,'unresolvedAdmissions',a.unresolved,'capturedResults',s.n,'appliedResults',s.applied,'pendingResults',s.pending,'reviewResults',s.review,
 'oldestPendingAtMs',season_ms(s.oldest),'entitlements',g.n,'granted',g.granted,'revoked',g.revoked,
 'pendingDelivery',(SELECT count(*) FROM season_delivery_outbox WHERE season_id=p_season AND delivered_at IS NULL),
 'openCases',c.n,'ledgerMismatches',ch.n,'workerHeartbeatAtMs',(SELECT season_ms(worker_heartbeat_at) FROM season_control WHERE singleton),
 'blockers',to_jsonb(array_remove(ARRAY[CASE WHEN a.unresolved>0 THEN 'unresolved_admissions' END,CASE WHEN s.pending>0 THEN 'pending_results' END,CASE WHEN s.review>0 OR c.n>0 THEN 'integrity_review' END,CASE WHEN ch.n>0 THEN 'ledger_mismatch' END],NULL)))
 FROM admissions a,sources s,grants g,checks ch,cases c
$$;
CREATE FUNCTION season_admin_detail(p_season uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('schemaVersion',1,'season',season_summary(s.id),'rules',season_rules(s.id),'validation',season_validation(season_rules(s.id),s.id),
 'latestPreview',(SELECT document FROM season_previews WHERE season_id=s.id AND document ? 'scenarios' ORDER BY created_at DESC LIMIT 1),'serverNowMs',season_ms(clock_timestamp()),'metrics',season_metrics(s.id))
 FROM seasons s WHERE s.id=p_season AND s.schema_version=1
$$;
CREATE FUNCTION season_board(p_season uuid,p_user uuid,p_snapshot uuid DEFAULT NULL,p_offset integer DEFAULT 0,p_limit integer DEFAULT 30,p_nearby boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;b season_board_snapshots%ROWTYPE;offset_row integer=p_offset;rows jsonb;own jsonb;total integer;final boolean=false;max_pos integer;final_id uuid;
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1;
 IF NOT FOUND OR s.lifecycle='draft' THEN RAISE EXCEPTION 'SEASON_NOT_FOUND';END IF;
 p_limit=least(100,greatest(1,p_limit));
 IF s.lifecycle IN('finalized','archived') THEN
  final=true;SELECT snapshot_id INTO final_id FROM season_finalizations WHERE season_id=s.id AND revision=s.outcome_revision;
  IF p_snapshot IS NOT NULL AND p_snapshot<>final_id THEN RETURN jsonb_build_object('schemaVersion',1,'seasonId',s.id,'snapshotId',final_id,'refreshRequired',true,'rows','[]'::jsonb,'ownStanding',NULL,'total',0,'evidenceRevision',s.outcome_revision,'createdAtMs',0,'expiresAtMs',NULL,'serverNowMs',season_ms(clock_timestamp()),'nextCursor',NULL,'final',true);END IF;
  SELECT count(*) INTO total FROM season_outcomes WHERE season_id=s.id AND revision=s.outcome_revision AND qualified AND eligibility='eligible';
  IF p_nearby THEN SELECT greatest(0,position-p_limit/2-1) INTO offset_row FROM(SELECT user_id,row_number() OVER(ORDER BY place,user_id)::integer position FROM season_outcomes WHERE season_id=s.id AND revision=s.outcome_revision AND qualified AND eligibility='eligible') q WHERE user_id=p_user;offset_row=coalesce(offset_row,0);END IF;
  SELECT coalesce(jsonb_agg(data ORDER BY position),'[]') INTO rows FROM(
   SELECT row_number() OVER(ORDER BY o.place,o.user_id)::integer position,jsonb_build_object('userId',o.user_id,'displayName','Player','avatarUrl','','place',o.place,'rating',o.rating,'earnedPeakRating',o.earned_peak_rating,'gamesPlayed',o.games_played,'ratedGames',o.rated_games,'qualifyingGames',o.qualifying_games,'distinctOpponents',o.distinct_opponents,'eligibility',o.eligibility,'qualified',o.qualified,'revision',s.outcome_revision) data
   FROM season_outcomes o WHERE o.season_id=s.id AND o.revision=s.outcome_revision AND o.qualified AND o.eligibility='eligible') q WHERE position>offset_row AND position<=offset_row+p_limit;
  SELECT jsonb_build_object('userId',o.user_id,'displayName','Player','avatarUrl','','place',o.place,'rating',o.rating,'earnedPeakRating',o.earned_peak_rating,'gamesPlayed',o.games_played,'ratedGames',o.rated_games,'qualifyingGames',o.qualifying_games,'distinctOpponents',o.distinct_opponents,'eligibility',o.eligibility,'qualified',o.qualified,'revision',s.outcome_revision) INTO own FROM season_outcomes o WHERE o.season_id=s.id AND o.revision=s.outcome_revision AND user_id=p_user;
  RETURN jsonb_build_object('schemaVersion',1,'seasonId',s.id,'snapshotId',final_id,'evidenceRevision',s.outcome_revision,'createdAtMs',(SELECT season_ms(published_at) FROM season_finalizations WHERE season_id=s.id AND revision=s.outcome_revision),'expiresAtMs',NULL,'serverNowMs',season_ms(clock_timestamp()),'total',total,'rows',rows,'ownStanding',own,'nextCursor',CASE WHEN offset_row+p_limit<total THEN final_id::text||':'||(offset_row+p_limit) ELSE NULL END,'refreshRequired',false,'final',true);
 END IF;
 IF p_snapshot IS NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_season::text,911));
  SELECT * INTO b FROM season_board_snapshots WHERE season_id=s.id AND created_at>clock_timestamp()-interval '15 seconds' ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND THEN
   -- Header and all rows observe the same compact projection snapshot.
   WITH ranked AS MATERIALIZED(SELECT e.*,rank() OVER(ORDER BY rating DESC)::integer shared_place,row_number() OVER(ORDER BY rating DESC,user_id)::integer position
    FROM season_entries e WHERE season_id=s.id AND eligibility='eligible' AND qualified_at IS NOT NULL),
   header AS(INSERT INTO season_board_snapshots(season_id,evidence_revision,eligible_population) VALUES(s.id,(SELECT coalesce(max(id),0) FROM season_rating_ledger WHERE season_id=s.id),(SELECT count(*) FROM ranked)) RETURNING *)
   INSERT INTO season_board_rows(snapshot_id,user_id,position,place,row_data)
   SELECT h.id,e.user_id,e.position,e.shared_place,season_entry_json((SELECT x FROM season_entries x WHERE x.season_id=s.id AND x.user_id=e.user_id),e.shared_place) FROM ranked e CROSS JOIN header h;
   SELECT * INTO b FROM season_board_snapshots WHERE season_id=s.id ORDER BY created_at DESC LIMIT 1;
  END IF;
 ELSE SELECT * INTO b FROM season_board_snapshots WHERE id=p_snapshot AND season_id=s.id;END IF;
 IF b.id IS NULL OR b.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('schemaVersion',1,'seasonId',s.id,'snapshotId',p_snapshot,'evidenceRevision',s.evidence_revision,'createdAtMs',0,'expiresAtMs',0,'serverNowMs',season_ms(clock_timestamp()),'total',0,'rows','[]'::jsonb,'ownStanding',NULL,'nextCursor',NULL,'refreshRequired',true,'final',false);END IF;
 IF p_nearby THEN SELECT greatest(0,position-p_limit/2-1) INTO offset_row FROM season_board_rows WHERE snapshot_id=b.id AND user_id=p_user;offset_row=coalesce(offset_row,0);END IF;
 SELECT coalesce(jsonb_agg(row_data ORDER BY position),'[]') INTO rows FROM season_board_rows WHERE snapshot_id=b.id AND position>offset_row AND position<=offset_row+p_limit;
 SELECT row_data INTO own FROM season_board_rows WHERE snapshot_id=b.id AND user_id=p_user;
 RETURN jsonb_build_object('schemaVersion',1,'seasonId',s.id,'snapshotId',b.id,'evidenceRevision',b.evidence_revision,'createdAtMs',season_ms(b.created_at),'expiresAtMs',season_ms(b.expires_at),'serverNowMs',season_ms(clock_timestamp()),'total',b.eligible_population,'rows',rows,'ownStanding',own,'nextCursor',CASE WHEN offset_row+p_limit<b.eligible_population THEN b.id::text||':'||(offset_row+p_limit) ELSE NULL END,'refreshRequired',false,'final',false);
END $$;
CREATE FUNCTION season_review_case(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_case uuid,p_decision text,p_reason text,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;c season_cases%ROWTYPE;prior jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));prior=season_mutation_receipt(p_actor,p_operation,p_hash);IF prior IS NOT NULL THEN RETURN p_season;END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT';END IF;
 SELECT * INTO c FROM season_cases WHERE id=p_case AND season_id=p_season FOR UPDATE;
 IF NOT FOUND OR c.state<>'open' THEN RAISE EXCEPTION 'SEASON_OPEN_CASE_REQUIRED';END IF;
 IF p_decision NOT IN('release','disqualify','exclude') OR length(trim(p_reason))<5 THEN RAISE EXCEPTION 'SEASON_INVALID_REVIEW_DECISION';END IF;
 IF p_decision='release' THEN
  UPDATE season_entries SET eligibility=CASE WHEN EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND user_id=c.user_id AND state='open' AND id<>c.id) THEN 'review' ELSE 'eligible' END,eligibility_reason=NULL,revision=revision+1 WHERE season_id=s.id AND user_id=c.user_id AND eligibility='review';
  UPDATE season_result_sources SET status='pending',last_error=NULL WHERE season_id=s.id AND match_id=c.match_id AND status='review';
  UPDATE season_match_admissions SET status='captured',terminal_reason=NULL WHERE season_id=s.id AND match_id=c.match_id AND EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=season_match_admissions.id);
 ELSIF p_decision='disqualify' THEN
  IF c.user_id IS NULL THEN RAISE EXCEPTION 'SEASON_PLAYER_CASE_REQUIRED';END IF;
  UPDATE season_entries SET eligibility='disqualified',eligibility_reason=p_reason,revision=revision+1 WHERE season_id=s.id AND user_id=c.user_id;
  UPDATE season_result_sources SET status='pending',last_error=NULL WHERE season_id=s.id AND match_id=c.match_id AND status='review';
  UPDATE season_match_admissions SET status='captured',terminal_reason=NULL WHERE season_id=s.id AND match_id=c.match_id AND EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=season_match_admissions.id);
 ELSE
  IF c.match_id IS NULL THEN RAISE EXCEPTION 'SEASON_MATCH_CASE_REQUIRED';END IF;
  UPDATE season_result_sources SET status='ineligible',last_error=p_reason WHERE season_id=s.id AND match_id=c.match_id;
  UPDATE season_match_admissions SET status='excluded',terminal_reason=p_reason WHERE season_id=s.id AND match_id=c.match_id;
 END IF;
 UPDATE season_cases SET state=CASE p_decision WHEN 'release' THEN 'released' WHEN 'disqualify' THEN 'disqualified' ELSE 'excluded' END,resolved_at=clock_timestamp(),decision_reason=p_reason,actor_id=p_actor WHERE id=c.id;
 UPDATE seasons SET revision=revision+1,evidence_revision=evidence_revision+1 WHERE id=s.id;
 -- A sealed result remains immutable until the separately approved correction.
 IF s.lifecycle NOT IN('finalized','archived') AND NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND state='open') AND EXISTS(SELECT 1 FROM season_rating_ledger l JOIN season_result_sources x ON x.id=l.source_id WHERE x.season_id=s.id AND x.status='ineligible') THEN PERFORM season_rebuild(s.id);END IF;
 INSERT INTO season_mutations(operation_id,actor_id,season_id,request_hash,action,result) VALUES(p_operation,p_actor,s.id,p_hash,'review',jsonb_build_object('seasonId',s.id,'response',season_admin_detail(s.id)));
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data) VALUES(s.id,p_operation,p_actor,'review',p_reason,to_jsonb(c),jsonb_build_object('decision',p_decision));
 RETURN s.id;
END $$;
CREATE FUNCTION season_operation(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_action text,p_body jsonb,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;r jsonb;prior jsonb;v jsonb;next_r integer;pr season_previews%ROWTYPE;e uuid;reason text=p_body->>'reason';
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));prior=season_mutation_receipt(p_actor,p_operation,p_hash);IF prior IS NOT NULL THEN RETURN p_season;END IF;
 IF p_action='reschedule' THEN PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT';END IF;
 IF length(trim(reason))<5 THEN RAISE EXCEPTION 'SEASON_REASON_REQUIRED';END IF;
 IF p_action='pause' THEN
  IF s.lifecycle<>'active' THEN RAISE EXCEPTION 'SEASON_ACTIVE_REQUIRED';END IF;UPDATE seasons SET admissions_paused=true,pause_reason=reason,revision=revision+1 WHERE id=s.id;
 ELSIF p_action='resume' THEN
  IF s.lifecycle<>'active' THEN RAISE EXCEPTION 'SEASON_ACTIVE_REQUIRED';END IF;
  IF season_hash(season_dependency_manifest(season_rules(s.id)))<>(SELECT dependency_hash FROM season_rule_revisions WHERE season_id=s.id AND revision=s.rules_revision) THEN RAISE EXCEPTION 'SEASON_DEPENDENCIES_CHANGED';END IF;
  UPDATE seasons SET admissions_paused=false,pause_reason=NULL,revision=revision+1 WHERE id=s.id;
 ELSIF p_action='cancel' THEN
  IF s.lifecycle NOT IN('draft','scheduled','active','settling') THEN RAISE EXCEPTION 'SEASON_CANNOT_CANCEL';END IF;
  UPDATE seasons SET lifecycle='cancelled',admissions_paused=true,cancellation_reason=reason,delivery_state='complete',revision=revision+1 WHERE id=s.id;
  UPDATE season_reward_entitlements SET state='revoked' WHERE season_id=s.id;
  UPDATE season_result_sources SET status='ineligible',last_error='season_cancelled: '||reason WHERE season_id=s.id AND status IN('pending','review');
  UPDATE season_match_admissions a SET status='excluded',terminal_reason='season_cancelled: '||reason WHERE season_id=s.id AND status IN('captured','review') AND EXISTS(SELECT 1 FROM season_result_sources WHERE admission_id=a.id);
 ELSIF p_action='archive' THEN
  IF s.lifecycle NOT IN('finalized','cancelled') THEN RAISE EXCEPTION 'SEASON_FINAL_REQUIRED';END IF;UPDATE seasons SET lifecycle='archived',revision=revision+1 WHERE id=s.id;
 ELSIF p_action='finalize' THEN PERFORM season_finalize(s.id);
 ELSIF p_action='retry_awards' THEN
  e=(p_body->>'entitlementId')::uuid;
  IF e IS NULL OR NOT EXISTS(SELECT 1 FROM season_reward_entitlements WHERE id=e AND season_id=s.id) THEN RAISE EXCEPTION 'SEASON_ENTITLEMENT_REQUIRED';END IF;
  UPDATE season_reward_entitlements SET state='pending',attempts=0,retry_at=clock_timestamp(),last_error=NULL WHERE id=e AND state='review';
  PERFORM season_grant_entitlement(e);UPDATE seasons SET revision=revision+1 WHERE id=s.id;
 ELSIF p_action='reconcile' THEN
  INSERT INTO season_jobs(season_id,kind) VALUES(s.id,'apply') ON CONFLICT(season_id,kind) DO NOTHING;
  UPDATE season_jobs SET state='pending',next_attempt_at=now(),error=NULL WHERE season_id=s.id AND (lease_expires_at IS NULL OR lease_expires_at<clock_timestamp());
  UPDATE seasons SET revision=revision+1 WHERE id=s.id;
 ELSIF p_action IN('reschedule','presentation') THEN
  IF p_action='reschedule' AND(s.lifecycle<>'scheduled' OR EXISTS(SELECT 1 FROM season_match_admissions WHERE season_id=s.id)) THEN RAISE EXCEPTION 'SEASON_ZERO_ADMISSION_SCHEDULE_REQUIRED';END IF;
  IF p_action='presentation' AND s.lifecycle='draft' THEN RAISE EXCEPTION 'SEASON_USE_DRAFT_SAVE';END IF;
  r=season_rules(s.id);
  IF p_action='reschedule' THEN r=r||jsonb_build_object('startsAtMs',p_body->'startsAtMs','endsAtMs',p_body->'endsAtMs');v=season_validation(r,s.id);IF NOT (v->>'valid')::boolean THEN RAISE EXCEPTION 'SEASON_RESCHEDULE_BLOCKED: %',v;END IF;
  ELSE
   IF p_body ? 'name' THEN r=jsonb_set(r,'{name}',p_body->'name');END IF;
   IF p_body ? 'description' THEN r=jsonb_set(r,'{description}',p_body->'description');END IF;
  END IF;
  next_r=s.rules_revision+1;
  INSERT INTO season_rule_revisions(season_id,revision,rules,rules_hash,dependency_manifest,dependency_hash,published_at,published_by)
   VALUES(s.id,next_r,r,season_hash(r),season_dependency_manifest(r),season_hash(season_dependency_manifest(r)),clock_timestamp(),p_actor);
  UPDATE seasons SET rules_revision=next_r,presentation_revision=presentation_revision+1,revision=revision+1,name=r#>>'{name,en}',
   start_date=to_timestamp((r->>'startsAtMs')::bigint/1000.0),end_date=to_timestamp((r->>'endsAtMs')::bigint/1000.0),settles_by=to_timestamp(((r->>'endsAtMs')::bigint+(r->>'maxMatchDurationMs')::bigint)/1000.0) WHERE id=s.id;
 ELSIF p_action='correct_outcome' THEN
  SELECT * INTO pr FROM season_previews WHERE id=(p_body->>'correctionPreviewId')::uuid AND season_id=s.id AND revision=s.revision AND expires_at>clock_timestamp() AND document->>'kind'='correction';
  IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_CORRECTION_PREVIEW_REQUIRED';END IF;
  IF pr.dependency_hash<>season_hash(jsonb_build_object('evidence',s.evidence_revision,'revision',s.revision)) THEN RAISE EXCEPTION 'SEASON_CORRECTION_PREVIEW_STALE';END IF;
  PERFORM season_rebuild(s.id);PERFORM season_finalize(s.id,reason);
 ELSE RAISE EXCEPTION 'SEASON_UNSUPPORTED_OPERATION';END IF;
 INSERT INTO season_mutations(operation_id,actor_id,season_id,request_hash,action,result) VALUES(p_operation,p_actor,s.id,p_hash,p_action,jsonb_build_object('seasonId',s.id,'response',season_admin_detail(s.id)));
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data) VALUES(s.id,p_operation,p_actor,p_action,reason,to_jsonb(s),season_summary(s.id));
 RETURN s.id;
END $$;
CREATE FUNCTION season_deliver_outbox(p_limit integer DEFAULT 20) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE o season_delivery_outbox%ROWTYPE;notification uuid;n integer=0;
BEGIN
 IF NOT(SELECT delivery_enabled FROM season_control WHERE singleton) THEN RETURN 0;END IF;
 FOR o IN SELECT * FROM season_delivery_outbox WHERE delivered_at IS NULL AND retry_at<=clock_timestamp() AND attempts<8 ORDER BY retry_at,id LIMIT least(50,greatest(1,p_limit)) FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   INSERT INTO notifications(user_id,type,title,body,data,action_url) VALUES(o.user_id,'system',
    CASE o.document->>'type' WHEN 'season_reward' THEN 'Season reward received' WHEN 'season_start' THEN 'The season has started' ELSE 'Season results published' END,
    CASE WHEN o.document->>'type'='season_start' THEN 'The published season is active. View its ranked competition rules.' ELSE 'Your permanent season result and rewards are available.' END,o.document,'/season/'||o.season_id) RETURNING id INTO notification;
   UPDATE season_delivery_outbox SET notification_id=notification,delivered_at=clock_timestamp(),attempts=attempts+1,last_error=NULL WHERE id=o.id;n=n+1;
  EXCEPTION WHEN OTHERS THEN UPDATE season_delivery_outbox SET attempts=attempts+1,retry_at=clock_timestamp()+least(3600,power(2,attempts+1)::integer)*interval '1 second',last_error=left(SQLERRM,500) WHERE id=o.id;END;
 END LOOP;
 RETURN n;
END $$;
CREATE FUNCTION season_correction_preview(p_season uuid,p_expected bigint,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;new_id uuid=gen_random_uuid();affected integer;added integer;revoked integer;result jsonb;
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected OR s.lifecycle NOT IN('finalized','archived') THEN RAISE EXCEPTION 'SEASON_FINAL_REVISION_REQUIRED';END IF;
 -- Compute through the production replay/finalizer in a rolled-back subtransaction.
 -- The preview commits only its bounded diff and never changes ownership.
 BEGIN
  PERFORM season_rebuild(s.id);PERFORM season_finalize(s.id,p_reason);
  SELECT count(*) INTO affected FROM season_outcomes n FULL JOIN season_outcomes o
   ON o.season_id=n.season_id AND o.user_id=n.user_id AND o.revision=s.outcome_revision
   WHERE n.season_id=s.id AND n.revision=s.outcome_revision+1 AND
    ROW(n.place,n.rating,n.earned_peak_rating,n.qualifying_games,n.eligibility) IS DISTINCT FROM ROW(o.place,o.rating,o.earned_peak_rating,o.qualifying_games,o.eligibility);
  SELECT count(*) INTO added FROM season_reward_entitlements WHERE season_id=s.id AND state='pending';
  SELECT count(*) INTO revoked FROM season_reward_entitlements WHERE season_id=s.id AND state='revoked' AND outcome_revision=s.outcome_revision+1;
  RAISE EXCEPTION USING ERRCODE='ZS001',MESSAGE='rollback_correction_preview';
 EXCEPTION WHEN SQLSTATE 'ZS001' THEN NULL;END;
 result=jsonb_build_object('kind','correction','previewId',new_id,'revision',s.revision,'affectedPlayers',affected,'grantsAdded',added,'grantsRevoked',revoked,'expiresAtMs',season_ms(clock_timestamp()+interval '15 minutes'));
 INSERT INTO season_previews(id,season_id,revision,rules_hash,dependency_hash,document) VALUES(new_id,s.id,s.revision,season_hash(season_rules(s.id)),season_hash(jsonb_build_object('evidence',s.evidence_revision,'revision',s.revision)),result);
 RETURN result-'kind';
END $$;
CREATE FUNCTION season_open_case(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_user uuid,p_match text,p_reason text,p_evidence jsonb,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;new_id uuid=gen_random_uuid();prior jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));prior=season_mutation_receipt(p_actor,p_operation,p_hash);IF prior IS NOT NULL THEN RETURN p_season;END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF NOT FOUND OR s.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT';END IF;
 IF p_user IS NULL AND p_match IS NULL THEN RAISE EXCEPTION 'SEASON_CASE_TARGET_REQUIRED';END IF;
 IF p_user IS NOT NULL AND NOT EXISTS(SELECT 1 FROM season_entries WHERE season_id=s.id AND user_id=p_user) THEN RAISE EXCEPTION 'SEASON_ENTRY_NOT_FOUND';END IF;
 IF p_match IS NOT NULL AND NOT EXISTS(SELECT 1 FROM season_match_admissions WHERE season_id=s.id AND match_id=p_match) THEN RAISE EXCEPTION 'SEASON_ADMISSION_NOT_FOUND';END IF;
 INSERT INTO season_cases(id,season_id,user_id,match_id,reason,evidence,actor_id) VALUES(new_id,s.id,p_user,p_match,p_reason,p_evidence,p_actor);
 UPDATE season_entries SET eligibility='review',eligibility_reason=p_reason,revision=revision+1 WHERE season_id=s.id AND user_id=p_user AND eligibility='eligible';
 UPDATE season_result_sources SET status='review' WHERE season_id=s.id AND match_id=p_match AND status='pending';
 UPDATE season_match_admissions SET status='review' WHERE season_id=s.id AND match_id=p_match AND status IN('captured','started','reserved');
 UPDATE seasons SET revision=revision+1,evidence_revision=evidence_revision+1 WHERE id=s.id;
 INSERT INTO season_mutations(operation_id,actor_id,season_id,request_hash,action,result) VALUES(p_operation,p_actor,s.id,p_hash,'open_case',jsonb_build_object('seasonId',s.id,'caseId',new_id,'response',season_admin_detail(s.id)));
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,after_data) VALUES(s.id,p_operation,p_actor,'open_case',p_reason,jsonb_build_object('caseId',new_id,'userId',p_user,'matchId',p_match));
 RETURN s.id;
END $$;
CREATE TABLE season_control_mutations(operation_id uuid PRIMARY KEY,actor_id uuid NOT NULL,request_hash text NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE season_control_audit(id bigserial PRIMARY KEY,operation_id uuid NOT NULL,actor_id uuid NOT NULL,reason text NOT NULL,before_data jsonb NOT NULL,after_data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TRIGGER season_control_audit_immutable BEFORE UPDATE OR DELETE ON season_control_audit FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE FUNCTION season_control_document(p_schema_ready boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('revision',revision,'admissionsEnabled',admissions_enabled,'applicationEnabled',application_enabled,
 'grantsEnabled',grants_enabled,'deliveryEnabled',delivery_enabled,'uiEnabled',ui_enabled,'publicationEnabled',publication_enabled,
 'workerHeartbeatAtMs',season_ms(worker_heartbeat_at),'schemaReady',p_schema_ready,'publicationReady',p_schema_ready AND publication_enabled AND admissions_enabled AND application_enabled AND grants_enabled AND ui_enabled AND coalesce(worker_heartbeat_at>clock_timestamp()-interval '5 minutes',false)) FROM season_control WHERE singleton
$$;
CREATE FUNCTION season_update_control(p_actor uuid,p_operation uuid,p_expected bigint,p_changes jsonb,p_reason text,p_hash text,p_schema_ready boolean) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c season_control%ROWTYPE;prior season_control_mutations%ROWTYPE;result jsonb;k text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_operation::text,410));
 SELECT * INTO prior FROM season_control_mutations WHERE operation_id=p_operation;
 IF FOUND THEN IF prior.actor_id<>p_actor OR prior.request_hash<>p_hash THEN RAISE EXCEPTION 'SEASON_OPERATION_CONFLICT';END IF;RETURN prior.result;END IF;
 SELECT * INTO c FROM season_control WHERE singleton FOR UPDATE;
 IF c.revision<>p_expected THEN RAISE EXCEPTION 'SEASON_CONTROL_REVISION_CONFLICT';END IF;
 FOREACH k IN ARRAY ARRAY['admissionsEnabled','applicationEnabled','grantsEnabled','deliveryEnabled','uiEnabled','publicationEnabled'] LOOP
  IF jsonb_typeof(p_changes->k)<>'boolean' THEN RAISE EXCEPTION 'SEASON_CONTROL_BOOLEAN_REQUIRED';END IF;
 END LOOP;
 IF (p_changes->>'publicationEnabled')::boolean AND (NOT p_schema_ready OR c.worker_heartbeat_at IS NULL OR c.worker_heartbeat_at<clock_timestamp()-interval '5 minutes'
  OR NOT(p_changes->>'admissionsEnabled')::boolean OR NOT(p_changes->>'applicationEnabled')::boolean OR NOT(p_changes->>'grantsEnabled')::boolean OR NOT(p_changes->>'uiEnabled')::boolean)
  THEN RAISE EXCEPTION 'SEASON_PUBLICATION_PREREQUISITES_UNREADY';END IF;
 UPDATE season_control SET admissions_enabled=(p_changes->>'admissionsEnabled')::boolean,application_enabled=(p_changes->>'applicationEnabled')::boolean,
  grants_enabled=(p_changes->>'grantsEnabled')::boolean,delivery_enabled=(p_changes->>'deliveryEnabled')::boolean,ui_enabled=(p_changes->>'uiEnabled')::boolean,
  publication_enabled=(p_changes->>'publicationEnabled')::boolean,revision=revision+1,updated_at=clock_timestamp() WHERE singleton;
 result=season_control_document(p_schema_ready);
 INSERT INTO season_control_mutations(operation_id,actor_id,request_hash,result) VALUES(p_operation,p_actor,p_hash,result);
 INSERT INTO season_control_audit(operation_id,actor_id,reason,before_data,after_data) VALUES(p_operation,p_actor,p_reason,to_jsonb(c),result);
 RETURN result;
END $$;
