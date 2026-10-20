-- Private, informational review only. These tables never update rating, bans,
-- season accounting or season cases. Application rollback preserves evidence.
CREATE TABLE IF NOT EXISTS fair_play_worker (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), backfill_started_at timestamptz NOT NULL DEFAULT now(),
 backfill_after_at timestamptz NOT NULL DEFAULT now()-interval '7 days', backfill_after_id text NOT NULL DEFAULT '',
 backfill_finished boolean NOT NULL DEFAULT false, last_started_at timestamptz, last_success_at timestamptz,
 last_error text, lease_until timestamptz, lease_token uuid
);
INSERT INTO fair_play_worker(id) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS fair_play_sources (
 match_id text PRIMARY KEY, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','pending_receipts','done','excluded','error')),
 discovered_at timestamptz NOT NULL DEFAULT now(), retry_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0,
 lease_token uuid, error_code text, completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS fair_play_sources_pending ON fair_play_sources(retry_at,match_id) WHERE state NOT IN ('done','excluded');
CREATE INDEX IF NOT EXISTS accepted_match_results_fair_play_backfill ON accepted_match_results(accepted_at,match_id) WHERE completed;
CREATE OR REPLACE FUNCTION enqueue_fair_play_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.completed AND (TG_OP='INSERT' OR NOT OLD.completed) THEN
  INSERT INTO fair_play_sources(match_id) VALUES(NEW.match_id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS fair_play_completed_source ON accepted_match_results;
CREATE TRIGGER fair_play_completed_source AFTER INSERT OR UPDATE OF completed ON accepted_match_results
 FOR EACH ROW EXECUTE FUNCTION enqueue_fair_play_source();
CREATE TABLE IF NOT EXISTS fair_play_facts (
 match_id text NOT NULL, user_id uuid NOT NULL, opponent_id uuid NOT NULL, completed_at timestamptz NOT NULL,
 fact jsonb NOT NULL, PRIMARY KEY(match_id,user_id)
);
CREATE INDEX IF NOT EXISTS fair_play_facts_subject_window ON fair_play_facts(user_id,completed_at DESC,match_id);
CREATE TABLE IF NOT EXISTS fair_play_subject_work (
 user_id uuid PRIMARY KEY, generation bigint NOT NULL DEFAULT 1, claimed_generation bigint,
 retry_at timestamptz NOT NULL DEFAULT now(), lease_token uuid, attempts integer NOT NULL DEFAULT 0, error_code text
);
CREATE TABLE IF NOT EXISTS fair_play_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, detector_family text NOT NULL,
 detector_version text NOT NULL, reason_summary text NOT NULL, priority text NOT NULL CHECK(priority IN ('normal','high')),
 status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','reviewing','monitoring','closed')),
 resolution text CHECK(resolution IN ('cleared','confirmed')), revision integer NOT NULL DEFAULT 1,
 evidence_revision integer NOT NULL DEFAULT 1, assigned_to uuid, monitor_until timestamptz,
 previous_case_id uuid REFERENCES fair_play_cases(id), created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(), newest_evidence_at timestamptz NOT NULL,
 CHECK ((status='closed')=(resolution IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS fair_play_one_active_case ON fair_play_cases(user_id,detector_family) WHERE status<>'closed';
CREATE INDEX IF NOT EXISTS fair_play_case_list ON fair_play_cases(status,updated_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS fair_play_monitoring_due ON fair_play_cases(monitor_until,id) WHERE status='monitoring';
CREATE TABLE IF NOT EXISTS fair_play_evidence (
 case_id uuid NOT NULL REFERENCES fair_play_cases(id), revision integer NOT NULL, fingerprint text NOT NULL,
 evidence jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(case_id,revision)
);
ALTER TABLE fair_play_evidence DROP CONSTRAINT IF EXISTS fair_play_evidence_case_id_fingerprint_key;
CREATE TABLE IF NOT EXISTS fair_play_case_sources (
 case_id uuid NOT NULL REFERENCES fair_play_cases(id), match_id text NOT NULL, PRIMARY KEY(case_id,match_id)
);
CREATE TABLE IF NOT EXISTS fair_play_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES fair_play_cases(id), actor_id uuid,
 action text NOT NULL, reason text NOT NULL, revision integer NOT NULL, evidence_revision integer NOT NULL,
 metadata jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS fair_play_events_case ON fair_play_events(case_id,created_at,id);
CREATE TABLE IF NOT EXISTS fair_play_operations (
 operation_id uuid PRIMARY KEY, actor_id uuid NOT NULL, request jsonb NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION fair_play_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Fair-play evidence, events and receipts are immutable'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['fair_play_facts','fair_play_evidence','fair_play_events','fair_play_operations','fair_play_case_sources'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS fair_play_immutable_row ON %I',t);
  EXECUTE format('CREATE TRIGGER fair_play_immutable_row BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION fair_play_immutable()',t);
 END LOOP;
END $$;

-- A fixed initial range with a durable keyset checkpoint. Completion transitions
-- after installation enqueue independently, including old accepted intents.
CREATE OR REPLACE FUNCTION fair_play_discover(p_limit integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE w fair_play_worker; r record; n integer:=0; BEGIN
 SELECT * INTO w FROM fair_play_worker WHERE id FOR UPDATE;
 IF w.backfill_finished THEN RETURN 0; END IF;
 FOR r IN SELECT match_id,accepted_at FROM accepted_match_results WHERE completed
  AND (accepted_at,match_id)>(w.backfill_after_at,w.backfill_after_id)
  AND accepted_at<=w.backfill_started_at ORDER BY accepted_at,match_id LIMIT least(greatest(p_limit,1),100) LOOP
  INSERT INTO fair_play_sources(match_id) VALUES(r.match_id) ON CONFLICT DO NOTHING;
  UPDATE fair_play_worker SET backfill_after_at=r.accepted_at,backfill_after_id=r.match_id WHERE id;
  n:=n+1;
 END LOOP;
 IF n<least(greatest(p_limit,1),100) THEN UPDATE fair_play_worker SET backfill_finished=true WHERE id; END IF;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION fair_play_commit_source(p_match text,p_token uuid,p_facts jsonb,p_state text,p_error text)
 RETURNS boolean LANGUAGE plpgsql AS $$ DECLARE f jsonb; BEGIN
 PERFORM 1 FROM fair_play_sources WHERE match_id=p_match AND lease_token=p_token FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_state NOT IN ('done','excluded','pending_receipts','error') THEN RAISE EXCEPTION 'Invalid source state'; END IF;
 IF p_state='done' THEN
  IF jsonb_array_length(p_facts)<>2 THEN RAISE EXCEPTION 'Paired facts required'; END IF;
  FOR f IN SELECT value FROM jsonb_array_elements(p_facts) LOOP
   INSERT INTO fair_play_facts(match_id,user_id,opponent_id,completed_at,fact)
    VALUES(p_match,(f->>'userId')::uuid,(f->>'opponentId')::uuid,(f->>'completedAt')::timestamptz,f) ON CONFLICT DO NOTHING;
   IF FOUND THEN INSERT INTO fair_play_subject_work(user_id) VALUES((f->>'userId')::uuid)
     ON CONFLICT(user_id) DO UPDATE SET generation=fair_play_subject_work.generation+1,retry_at=least(fair_play_subject_work.retry_at,now()); END IF;
  END LOOP;
 END IF;
 UPDATE fair_play_sources SET state=p_state,error_code=p_error,lease_token=NULL,
  retry_at=now()+CASE WHEN p_state='error' THEN interval '1 hour' ELSE interval '2 minutes' END,
  completed_at=CASE WHEN jsonb_array_length(p_facts)>0 THEN (p_facts->0->>'completedAt')::timestamptz ELSE completed_at END
  WHERE match_id=p_match;
 RETURN true;
END $$;

-- Publish only new qualifying source identities. Rolling time windows or worker
-- replay cannot undo notes/ownership or resurrect acknowledged evidence.
CREATE OR REPLACE FUNCTION fair_play_publish(p_user uuid,p_family text,p_version text,p_fingerprint text,p_evidence jsonb)
 RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE c fair_play_cases; previous_id uuid; new_material boolean; m text; BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text||':'||p_family,169));
 SELECT * INTO c FROM fair_play_cases WHERE user_id=p_user AND detector_family=p_family AND status<>'closed' FOR UPDATE;
 SELECT EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_evidence->'sourceMatchIds') s(match_id)
  WHERE NOT EXISTS(SELECT 1 FROM fair_play_case_sources cs JOIN fair_play_cases cc ON cc.id=cs.case_id
   WHERE cc.user_id=p_user AND cc.detector_family=p_family AND cs.match_id=s.match_id)) INTO new_material;
 IF c.id IS NOT NULL THEN
  IF EXISTS(SELECT 1 FROM fair_play_evidence WHERE case_id=c.id AND revision=c.evidence_revision AND fingerprint=p_fingerprint) THEN RETURN c.id; END IF;
 ELSIF NOT new_material OR jsonb_array_length(p_evidence->'signals')=0 THEN RETURN NULL;
 END IF;
 IF c.id IS NULL THEN
  SELECT id INTO previous_id FROM fair_play_cases WHERE user_id=p_user AND detector_family=p_family ORDER BY created_at DESC,id DESC LIMIT 1;
  INSERT INTO fair_play_cases(user_id,detector_family,detector_version,reason_summary,priority,previous_case_id,newest_evidence_at)
   VALUES(p_user,p_family,p_version,p_evidence->>'reasonSummary',CASE WHEN jsonb_array_length(p_evidence->'signals')>1 THEN 'high' ELSE 'normal' END,
    previous_id,(p_evidence->>'windowEnd')::timestamptz) RETURNING * INTO c;
 ELSE
  UPDATE fair_play_cases SET revision=revision+1,evidence_revision=evidence_revision+1,updated_at=now(),
   detector_version=p_version,reason_summary=p_evidence->>'reasonSummary',
   priority=CASE WHEN jsonb_array_length(p_evidence->'signals')>1 THEN 'high' ELSE 'normal' END,
   newest_evidence_at=(p_evidence->>'windowEnd')::timestamptz WHERE id=c.id RETURNING * INTO c;
 END IF;
 INSERT INTO fair_play_evidence(case_id,revision,fingerprint,evidence) VALUES(c.id,c.evidence_revision,p_fingerprint,
  (p_evidence-'sourceMatchIds'-'reasonSummary')||jsonb_build_object('revision',c.evidence_revision,'fingerprint',p_fingerprint));
 FOR m IN SELECT value->>'matchId' FROM jsonb_array_elements(p_evidence->'matches') LOOP
  INSERT INTO fair_play_case_sources(case_id,match_id) VALUES(c.id,m) ON CONFLICT DO NOTHING;
 END LOOP;
 INSERT INTO fair_play_events(case_id,action,reason,revision,evidence_revision,metadata)
  VALUES(c.id,CASE WHEN c.evidence_revision=1 THEN 'created' ELSE 'evidence_added' END,'Combined signals require human review.',c.revision,c.evidence_revision,
   jsonb_build_object('detectorVersion',p_version,'fingerprint',p_fingerprint));
 RETURN c.id;
END $$;

CREATE OR REPLACE FUNCTION fair_play_publish_work(p_user uuid,p_family text,p_version text,p_fingerprint text,p_evidence jsonb,p_token uuid,p_generation bigint)
 RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
 -- Facts can arrive after analysis, or an expired lease can be reclaimed.
 -- Never let an older snapshot replace evidence published by the newer owner.
 PERFORM 1 FROM fair_play_subject_work WHERE user_id=p_user AND lease_token=p_token
  AND generation=p_generation AND claimed_generation=p_generation FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN fair_play_publish(p_user,p_family,p_version,p_fingerprint,p_evidence);
END $$;

CREATE OR REPLACE FUNCTION fair_play_wake_monitoring(p_limit integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE c fair_play_cases; deadline timestamptz; n integer:=0; BEGIN
 FOR c IN SELECT * FROM fair_play_cases WHERE status='monitoring' AND monitor_until<=now()
  ORDER BY monitor_until,id LIMIT least(greatest(p_limit,1),20) FOR UPDATE SKIP LOCKED LOOP
  deadline:=c.monitor_until;
  UPDATE fair_play_cases SET status=CASE WHEN assigned_to IS NULL THEN 'open' ELSE 'reviewing' END,
   monitor_until=NULL,revision=revision+1,updated_at=now() WHERE id=c.id RETURNING * INTO c;
  INSERT INTO fair_play_events(case_id,action,reason,revision,evidence_revision,metadata)
   VALUES(c.id,'monitoring_due','Monitoring date reached; review is due.',c.revision,c.evidence_revision,jsonb_build_object('monitorUntil',deadline));
  n:=n+1;
 END LOOP;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION fair_play_health() RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('lastStartedAt',w.last_started_at,'lastSuccessAt',w.last_success_at,
  'stale',NOT w.backfill_finished OR w.last_success_at IS NULL OR w.last_success_at<now()-interval '5 minutes',
  'status',CASE WHEN w.last_error IS NOT NULL OR EXISTS(SELECT 1 FROM fair_play_subject_work WHERE error_code IN ('facts_truncated','analysis_unavailable')) THEN 'unavailable' WHEN NOT w.backfill_finished OR w.last_success_at IS NULL OR w.last_success_at<now()-interval '5 minutes' THEN 'stale' ELSE 'ready' END,
  'pendingSources',(SELECT count(*) FROM fair_play_sources WHERE state NOT IN ('done','excluded')),
  'oldestPendingAt',(SELECT min(discovered_at) FROM fair_play_sources WHERE state NOT IN ('done','excluded')),
  'failedSources',(SELECT count(*) FROM fair_play_sources WHERE state='error'),
  'pendingSubjects',(SELECT count(*) FROM fair_play_subject_work),
  'failedSubjects',(SELECT count(*) FROM fair_play_subject_work WHERE error_code IN ('facts_truncated','analysis_unavailable')),
  'sourceLagSeconds',(SELECT CASE WHEN min(discovered_at) IS NULL THEN NULL ELSE greatest(0,extract(epoch FROM now()-min(discovered_at))) END FROM fair_play_sources WHERE state NOT IN ('done','excluded')),
  'lastError',CASE WHEN w.last_error IS NOT NULL THEN 'The scanner could not finish its last run.' WHEN EXISTS(SELECT 1 FROM fair_play_subject_work WHERE error_code='facts_truncated') THEN 'Some evidence exceeds the bounded scan limit; analysis remains pending.' WHEN EXISTS(SELECT 1 FROM fair_play_subject_work WHERE error_code='analysis_unavailable') THEN 'Some player evidence could not be analyzed; retry is pending.' ELSE NULL END,
  'backfillStartedAt',w.backfill_started_at) FROM fair_play_worker w WHERE id
$$;
CREATE OR REPLACE FUNCTION fair_play_summary(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',c.id,'userId',c.user_id,'username',coalesce(u.username,''),'displayName',coalesce(nullif(u.display_name,''),u.username,'Player'),
  'detectorFamily',c.detector_family,'reasonSummary',c.reason_summary,'priority',c.priority,'status',c.status,
  'signals',e.evidence->'signals','matchCount',jsonb_array_length(e.evidence->'matches'),'revision',c.revision,'evidenceRevision',c.evidence_revision,
  'assignedTo',c.assigned_to,'assignedName',coalesce(nullif(a.display_name,''),a.username),'createdAt',c.created_at,'updatedAt',c.updated_at,
  'newestEvidenceAt',c.newest_evidence_at,'resolution',c.resolution,'monitorUntil',c.monitor_until,'previousCaseId',c.previous_case_id)
 FROM fair_play_cases c LEFT JOIN users u ON u.id=c.user_id LEFT JOIN users a ON a.id=c.assigned_to
 JOIN fair_play_evidence e ON e.case_id=c.id AND e.revision=c.evidence_revision WHERE c.id=p_id
$$;
CREATE OR REPLACE FUNCTION fair_play_detail(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('case',fair_play_summary(c.id),'evidence',e.evidence,
  'events',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'action',v.action,'actorId',v.actor_id,'actorName',coalesce(nullif(u.display_name,''),u.username,'Scanner'),
    'reason',v.reason,'createdAt',v.created_at,'revision',v.revision,'evidenceRevision',v.evidence_revision,'metadata',v.metadata) ORDER BY v.created_at,v.id)
    FROM (SELECT * FROM fair_play_events WHERE case_id=c.id ORDER BY created_at DESC,id DESC LIMIT 200) v LEFT JOIN users u ON u.id=v.actor_id),'[]'::jsonb),
  'eventsTruncated',(SELECT count(*)>200 FROM fair_play_events WHERE case_id=c.id),'health',fair_play_health())
 FROM fair_play_cases c JOIN fair_play_evidence e ON e.case_id=c.id AND e.revision=c.evidence_revision WHERE c.id=p_id
$$;

-- Authorization, CAS, transition, immutable event, shared audit and operation
-- receipt share one database transaction. Runtime still authorizes every call.
CREATE OR REPLACE FUNCTION fair_play_review(p_actor uuid,p_telegram bigint,p_bootstrap boolean,p_request jsonb)
 RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c fair_play_cases; before_case jsonb; response jsonb; saved fair_play_operations; action text:=p_request->>'action';
 manage boolean; level text; deadline timestamptz; BEGIN
 SELECT admin_level INTO level FROM admin_users WHERE telegram_id=p_telegram AND is_active FOR SHARE;
 IF (NOT coalesce(p_bootstrap,false) AND level IS NULL) OR EXISTS(SELECT 1 FROM user_bans WHERE (user_id=p_actor OR telegram_id=p_telegram) AND is_active AND (is_permanent OR expires_at>now())) THEN RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','permission','message','Fair-play review permission is required.')); END IF;
 manage:=coalesce(p_bootstrap,false) OR coalesce(level='super_admin',false);
 IF action='reopen' AND NOT manage THEN RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','permission','message','Fair-play manage permission is required.')); END IF;
 -- Serialize an operation before case lookup, including cross-case UUID reuse.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_request->>'operationId',170));
 SELECT * INTO saved FROM fair_play_operations WHERE operation_id=(p_request->>'operationId')::uuid;
 IF FOUND THEN
  IF saved.actor_id<>p_actor OR saved.request<>p_request THEN RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','operation_reused','message','This operation identity has already been used for a different request.')); END IF;
  RETURN saved.result;
 END IF;
 IF action NOT IN ('claim','release','note','monitor','clear','confirm','reopen') OR length(btrim(coalesce(p_request->>'reason','')))<5 OR length(p_request->>'reason')>1000
  OR (p_request->>'expectedRevision')::integer<1 OR (p_request->>'expectedEvidenceRevision')::integer<1 THEN
  RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','validation','message','A valid action, reason and current revisions are required.')); END IF;
 SELECT * INTO c FROM fair_play_cases WHERE id=(p_request->>'id')::uuid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','not_found','message','Case not found.')); END IF;
 IF c.revision<>(p_request->>'expectedRevision')::integer OR c.evidence_revision<>(p_request->>'expectedEvidenceRevision')::integer THEN
  RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','conflict','message','Case or evidence changed. Reload and inspect the current evidence.')); END IF;
 IF c.assigned_to IS NOT NULL AND c.assigned_to<>p_actor AND NOT manage AND action<>'note' THEN
  RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','conflict','message','Another reviewer owns this case.')); END IF;
 IF (action='reopen' AND c.status<>'closed') OR (c.status='closed' AND action NOT IN ('reopen','note')) OR (action='release' AND c.assigned_to IS NULL) THEN
  RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','validation','message','This action is unavailable in the current case state.')); END IF;
 IF action='reopen' AND EXISTS(SELECT 1 FROM fair_play_cases WHERE user_id=c.user_id AND detector_family=c.detector_family AND status<>'closed') THEN
  RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','conflict','message','A newer active follow-up exists. Review that case.')); END IF;
 IF action='monitor' THEN
  BEGIN deadline:=(p_request->>'monitorUntil')::timestamptz; EXCEPTION WHEN OTHERS THEN deadline:=NULL; END;
  IF deadline IS NULL OR deadline<=now() OR deadline>now()+interval '90 days' THEN
   RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','validation','message','Choose a future monitoring date within 90 days.')); END IF;
 ELSIF p_request ? 'monitorUntil' THEN RETURN jsonb_build_object('ok',false,'error',jsonb_build_object('code','validation','message','Monitoring date is only valid for monitoring.')); END IF;
 before_case:=to_jsonb(c);
 UPDATE fair_play_cases SET revision=revision+1,updated_at=now(),
  assigned_to=CASE WHEN action='claim' THEN p_actor WHEN action='release' THEN NULL ELSE assigned_to END,
  status=CASE WHEN action='claim' THEN 'reviewing' WHEN action IN ('release','reopen') THEN 'open' WHEN action='monitor' THEN 'monitoring' WHEN action IN ('clear','confirm') THEN 'closed' ELSE status END,
  resolution=CASE WHEN action='clear' THEN 'cleared' WHEN action='confirm' THEN 'confirmed' WHEN action='reopen' THEN NULL ELSE resolution END,
  monitor_until=CASE WHEN action='monitor' THEN deadline WHEN action IN ('clear','confirm','reopen','release') THEN NULL ELSE monitor_until END
  WHERE id=c.id RETURNING * INTO c;
 INSERT INTO fair_play_events(case_id,actor_id,action,reason,revision,evidence_revision,metadata)
  VALUES(c.id,p_actor,action,p_request->>'reason',c.revision,c.evidence_revision,jsonb_build_object('operationId',p_request->>'operationId','monitorUntil',deadline,'ownershipOverride',action<>'note' AND before_case->>'assigned_to' IS NOT NULL AND before_case->>'assigned_to'<>p_actor::text));
 INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value,metadata)
  VALUES(p_actor,p_telegram,'fair_play_'||action,'fair_play_case',c.id::text,before_case,to_jsonb(c),
   jsonb_build_object('operationId',p_request->>'operationId','reason',p_request->>'reason','evidenceRevision',c.evidence_revision));
 response:=jsonb_build_object('ok',true,'detail',fair_play_detail(c.id));
 INSERT INTO fair_play_operations(operation_id,actor_id,request,result) VALUES((p_request->>'operationId')::uuid,p_actor,p_request,response);
 RETURN response;
END $$;
