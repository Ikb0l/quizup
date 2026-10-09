CREATE FUNCTION season_delivery_state(p_season uuid) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN EXISTS(SELECT 1 FROM season_reward_entitlements WHERE season_id=p_season AND state='review') THEN 'review'
  WHEN EXISTS(SELECT 1 FROM season_reward_entitlements WHERE season_id=p_season AND state='pending') THEN
   CASE WHEN EXISTS(SELECT 1 FROM season_reward_entitlements WHERE season_id=p_season AND state='granted') THEN 'running' ELSE 'pending' END
  WHEN EXISTS(SELECT 1 FROM seasons WHERE id=p_season AND lifecycle IN('finalized','archived','cancelled')) THEN 'complete' ELSE 'pending' END
$$;
CREATE FUNCTION season_reward_candidates(p_season uuid,p_revision integer)
RETURNS TABLE(user_id uuid,instance_id text,definition jsonb,reward_rule jsonb) LANGUAGE sql STABLE AS $$
 WITH rules AS(SELECT season_rules(p_season) r),candidates AS(
  SELECT o.user_id,'season:'||p_season||':'||(d->>'id')||':v'||(d->>'version') instance_id,d definition,rr reward_rule,
   row_number() OVER(PARTITION BY o.user_id,rr->>'family' ORDER BY
    CASE rr->>'basis' WHEN 'placement' THEN -(rr->>'maximumPlace')::integer WHEN 'earned_tier' THEN (rr->>'minimumRating')::integer
     ELSE (rr->>'minimumGames')::integer*100+(rr->>'minimumOpponents')::integer END DESC,rr->>'id') best
  FROM season_outcomes o JOIN season_finalizations f ON f.season_id=o.season_id AND f.revision=o.revision
  CROSS JOIN rules CROSS JOIN LATERAL jsonb_array_elements(r->'rewardRules') rr
  JOIN LATERAL jsonb_array_elements(r->'rewards') d ON d->>'id'=rr->>'rewardId'
  WHERE o.season_id=p_season AND o.revision=p_revision AND o.eligibility='eligible' AND (
   rr->>'basis'='participation' AND o.qualifying_games>=(rr->>'minimumGames')::integer AND o.distinct_opponents>=(rr->>'minimumOpponents')::integer
   OR rr->>'basis'='earned_tier' AND o.qualified AND o.earned_peak_rating IS NOT NULL AND o.earned_peak_rating>=(rr->>'minimumRating')::integer
   OR rr->>'basis'='placement' AND o.qualified AND f.qualified_field>=(r->>'minimumPlacementField')::integer AND o.place<=(rr->>'maximumPlace')::integer)
 ) SELECT DISTINCT ON(c.user_id,c.instance_id) c.user_id,c.instance_id,c.definition,c.reward_rule FROM candidates c WHERE best=1 ORDER BY c.user_id,c.instance_id,c.reward_rule->>'id'
$$;
CREATE FUNCTION season_finalize(p_season uuid,p_correction text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;r jsonb;rev integer;field integer;evidence_count integer;h text;watermark bigint;
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_NOT_FOUND';END IF;
 IF s.lifecycle IN('finalized','archived') AND p_correction IS NULL THEN RETURN jsonb_build_object('finalized',true,'revision',s.outcome_revision,'alreadyFinalized',true);END IF;
 IF p_correction IS NULL AND (clock_timestamp()<s.end_date OR s.lifecycle NOT IN('active','settling')) THEN RAISE EXCEPTION 'SEASON_NOT_READY_TO_FINALIZE';END IF;
 IF p_correction IS NOT NULL AND s.lifecycle NOT IN('finalized','archived') THEN RAISE EXCEPTION 'SEASON_CORRECTION_REQUIRES_FINAL';END IF;
 IF EXISTS(SELECT 1 FROM season_match_admissions WHERE season_id=s.id AND status NOT IN('applied','excluded','cancelled'))
  OR EXISTS(SELECT 1 FROM season_result_sources WHERE season_id=s.id AND status IN('pending','review'))
  OR EXISTS(SELECT 1 FROM season_entries WHERE season_id=s.id AND eligibility='review')
  OR EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND state='open') THEN RAISE EXCEPTION 'SEASON_UNRESOLVED_EVIDENCE';END IF;
 r=season_rules(s.id);rev=s.outcome_revision+1;
 SELECT count(*) INTO field FROM season_entries WHERE season_id=s.id AND eligibility='eligible' AND qualified_at IS NOT NULL;
 SELECT count(*),coalesce(max(a.ordinal),0),season_hash(coalesce(jsonb_agg(jsonb_build_object('id',a.id,'ordinal',a.ordinal,'status',a.status,'hash',src.facts_hash) ORDER BY a.ordinal),'[]'))
 INTO evidence_count,watermark,h FROM season_match_admissions a LEFT JOIN season_result_sources src ON src.admission_id=a.id WHERE a.season_id=s.id;
 INSERT INTO season_finalizations(season_id,revision,cutoff_at,evidence_watermark,evidence_count,evidence_hash,rules_hash,qualified_field,correction_notice)
 SELECT s.id,rev,s.end_date,watermark,evidence_count,h,rules_hash,field,p_correction FROM season_rule_revisions WHERE season_id=s.id AND revision=s.rules_revision;
 INSERT INTO season_outcomes(season_id,user_id,revision,place,rating,earned_peak_rating,games_played,rated_games,qualifying_games,distinct_opponents,eligibility,qualified)
 SELECT s.id,e.user_id,rev,places.place,e.rating,e.earned_peak_rating,e.games_played,e.rated_games,e.qualifying_games,e.distinct_opponents,e.eligibility,e.qualified_at IS NOT NULL
 FROM season_entries e LEFT JOIN(SELECT user_id,rank() OVER(ORDER BY rating DESC)::integer place FROM season_entries WHERE season_id=s.id AND eligibility='eligible' AND qualified_at IS NOT NULL) places ON places.user_id=e.user_id WHERE e.season_id=s.id;
 -- Durable identity is stable across result corrections and re-entitlement.
 INSERT INTO season_reward_entitlements(season_id,user_id,instance_id,definition,reward_rule,outcome_revision)
 SELECT s.id,c.user_id,c.instance_id,c.definition,c.reward_rule,rev FROM season_reward_candidates(s.id,rev) c
 ON CONFLICT(season_id,user_id,instance_id) DO UPDATE SET outcome_revision=excluded.outcome_revision,reward_rule=excluded.reward_rule,
 state=CASE WHEN season_reward_entitlements.state='revoked' THEN 'pending' ELSE season_reward_entitlements.state END,retry_at=now();
 UPDATE season_reward_entitlements e SET state='revoked',outcome_revision=rev WHERE season_id=s.id AND state<>'revoked'
  AND NOT EXISTS(SELECT 1 FROM season_reward_candidates(s.id,rev) c WHERE c.user_id=e.user_id AND c.instance_id=e.instance_id);
 UPDATE season_cosmetic_grants g SET valid=false,revoked_at=clock_timestamp() FROM season_reward_entitlements e
 WHERE g.entitlement_id=e.id AND e.season_id=s.id AND e.state='revoked' AND g.valid;
 UPDATE seasons SET lifecycle=CASE WHEN lifecycle='archived' THEN 'archived' ELSE 'finalized' END,outcome_revision=rev,
  revision=revision+1,delivery_state=CASE WHEN EXISTS(SELECT 1 FROM season_reward_entitlements WHERE season_id=s.id AND state='pending') THEN 'pending' ELSE 'complete' END WHERE id=s.id;
 INSERT INTO season_jobs(season_id,kind) VALUES(s.id,'awards') ON CONFLICT(season_id,kind) DO NOTHING;
 IF coalesce((r#>>'{notifications,results}')::boolean,false) THEN
  INSERT INTO season_delivery_outbox(season_id,user_id,event_key,document)
  SELECT s.id,user_id,'outcome:'||rev,jsonb_build_object('type','season_result','seasonId',s.id,'revision',rev,'correction',p_correction)
  FROM season_entries WHERE season_id=s.id ON CONFLICT DO NOTHING;
 END IF;
 RETURN jsonb_build_object('finalized',true,'revision',rev,'qualifiedField',field,'evidenceHash',h);
END $$;
CREATE FUNCTION season_grant_entitlement(p_entitlement uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e season_reward_entitlements%ROWTYPE;g season_cosmetic_grants%ROWTYPE;receipt uuid;s seasons%ROWTYPE;
BEGIN
 SELECT * INTO e FROM season_reward_entitlements WHERE id=p_entitlement;
 IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_ENTITLEMENT_NOT_FOUND';END IF;
 SELECT * INTO s FROM seasons WHERE id=e.season_id FOR SHARE;
 SELECT * INTO e FROM season_reward_entitlements WHERE id=p_entitlement FOR UPDATE;
 IF s.lifecycle NOT IN('finalized','archived') OR e.state IN('revoked','review') THEN RETURN jsonb_build_object('granted',false,'state',e.state);END IF;
 SELECT * INTO g FROM season_cosmetic_grants WHERE entitlement_id=e.id;
 IF FOUND AND g.valid THEN RETURN jsonb_build_object('granted',true,'receiptId',g.receipt_id,'alreadyGranted',true);END IF;
 IF NOT (SELECT grants_enabled FROM season_control WHERE singleton) THEN RETURN jsonb_build_object('granted',false,'state','paused');END IF;
 receipt=coalesce(e.receipt_id,gen_random_uuid());
 INSERT INTO season_cosmetic_grants(entitlement_id,user_id,season_id,instance_id,kind,definition,receipt_id)
 VALUES(e.id,e.user_id,e.season_id,e.instance_id,e.definition->>'kind',e.definition,receipt)
 ON CONFLICT(entitlement_id) DO UPDATE SET valid=true,revoked_at=NULL;
 UPDATE season_reward_entitlements SET state='granted',receipt_id=receipt,granted_at=coalesce(granted_at,clock_timestamp()),last_error=NULL WHERE id=e.id;
 IF coalesce((season_rules(e.season_id)#>>'{notifications,rewards}')::boolean,false) THEN
  INSERT INTO season_delivery_outbox(season_id,user_id,event_key,document) VALUES(e.season_id,e.user_id,'reward:'||e.id,
   jsonb_build_object('type','season_reward','entitlementId',e.id,'receiptId',receipt,'instanceId',e.instance_id,'seasonId',e.season_id)) ON CONFLICT DO NOTHING;
 END IF;
 RETURN jsonb_build_object('granted',true,'receiptId',receipt,'alreadyGranted',false);
END $$;
CREATE FUNCTION season_rebuild(p_season uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE s seasons%ROWTYPE;src record;projection integer;result integer=0;
BEGIN
 SELECT * INTO s FROM seasons WHERE id=p_season FOR UPDATE;
 IF EXISTS(SELECT 1 FROM season_cases WHERE season_id=s.id AND state='open') THEN RAISE EXCEPTION 'SEASON_UNRESOLVED_REVIEW';END IF;
 PERFORM user_id FROM season_entries WHERE season_id=s.id ORDER BY user_id FOR UPDATE;
 SELECT coalesce(max(projection_revision),0)+1 INTO projection FROM season_rating_ledger WHERE season_id=s.id;
 DELETE FROM season_opponents WHERE season_id=s.id;
 UPDATE season_entries SET rating=seed_rating,earned_peak_rating=NULL,games_played=0,rated_games=0,qualifying_games=0,distinct_opponents=0,qualified_at=NULL,revision=revision+1 WHERE season_id=s.id;
 UPDATE season_result_sources SET status='pending' WHERE season_id=s.id AND status='applied';
 UPDATE season_match_admissions a SET status='captured' FROM season_result_sources x WHERE x.admission_id=a.id AND a.season_id=s.id AND x.status='pending';
 FOR src IN SELECT x.id FROM season_result_sources x JOIN season_match_admissions a ON a.id=x.admission_id WHERE x.season_id=s.id AND x.status='pending' ORDER BY a.ordinal LOOP
  IF NOT season_apply_source(src.id,projection,true) THEN RAISE EXCEPTION 'SEASON_REBUILD_BLOCKED';END IF;result=result+1;
 END LOOP;
 RETURN result;
END $$;
CREATE FUNCTION season_claim_job(p_owner text,p_kind text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j season_jobs%ROWTYPE;
BEGIN
 SELECT * INTO j FROM season_jobs WHERE state IN('pending','running','retry') AND next_attempt_at<=clock_timestamp()
  AND (lease_expires_at IS NULL OR lease_expires_at<clock_timestamp()) AND (p_kind IS NULL OR kind=p_kind)
  ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL;END IF;
 UPDATE season_jobs SET state='running',generation=generation+1,lease_owner=p_owner,lease_expires_at=clock_timestamp()+interval '30 seconds',attempts=attempts+1,updated_at=clock_timestamp()
 WHERE id=j.id RETURNING * INTO j;
 RETURN to_jsonb(j);
END $$;
CREATE FUNCTION season_run_job(p_job uuid,p_owner text,p_generation integer,p_limit integer DEFAULT 20) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE j season_jobs%ROWTYPE;src record;e record;n integer=0;blocked integer=0;result jsonb;done boolean=false;
BEGIN
 SELECT * INTO j FROM season_jobs WHERE id=p_job;
 IF j.kind='lifecycle' THEN
  PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;
  PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;
  PERFORM id FROM seasons WHERE id=j.season_id FOR UPDATE;
 ELSE PERFORM id FROM seasons WHERE id=j.season_id FOR SHARE;END IF;
 SELECT * INTO j FROM season_jobs WHERE id=p_job FOR UPDATE;
 IF NOT FOUND OR j.lease_owner<>p_owner OR j.generation<>p_generation OR j.lease_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'SEASON_STALE_LEASE';END IF;
 p_limit=least(50,greatest(1,p_limit));
 IF j.kind='lifecycle' THEN
  IF EXISTS(SELECT 1 FROM seasons WHERE id=j.season_id AND lifecycle='scheduled') THEN result=season_activate(j.season_id);
   done=coalesce((result->>'active')::boolean,false);
  ELSE
   UPDATE seasons SET lifecycle='settling',revision=revision+1 WHERE id=j.season_id AND lifecycle='active' AND end_date<=clock_timestamp();
   done=NOT EXISTS(SELECT 1 FROM seasons WHERE id=j.season_id AND lifecycle IN('scheduled','active'));
  END IF;
 ELSIF j.kind='apply' THEN
  FOR src IN SELECT x.id FROM season_result_sources x JOIN season_match_admissions a ON a.id=x.admission_id
   WHERE x.season_id=j.season_id AND x.status='pending' AND x.retry_at<=clock_timestamp()
    AND NOT EXISTS(SELECT 1 FROM season_match_admissions earlier WHERE earlier.season_id=a.season_id AND earlier.ordinal<a.ordinal
      AND(earlier.user_low IN(a.user_low,a.user_high) OR earlier.user_high IN(a.user_low,a.user_high)) AND earlier.status NOT IN('applied','excluded','cancelled'))
    AND NOT EXISTS(SELECT 1 FROM season_entries held WHERE held.season_id=a.season_id AND held.user_id IN(a.user_low,a.user_high) AND held.eligibility='review')
    ORDER BY a.ordinal LIMIT p_limit LOOP
   BEGIN
    IF season_apply_source(src.id) THEN n=n+1;ELSE
     UPDATE season_result_sources SET retry_at=clock_timestamp()+interval '5 seconds' WHERE id=src.id AND status='pending';
     blocked=blocked+1;END IF;
   EXCEPTION WHEN OTHERS THEN
    UPDATE season_result_sources SET attempts=attempts+1,last_error=left(SQLERRM,500),retry_at=clock_timestamp()+least(3600,power(2,attempts+1)::integer)*interval '1 second',status=CASE WHEN attempts>=7 THEN 'review' ELSE status END WHERE id=src.id;
    UPDATE season_match_admissions a SET status='review' FROM season_result_sources x WHERE x.id=src.id AND x.admission_id=a.id AND x.status='review';
    INSERT INTO season_cases(season_id,match_id,reason,evidence) SELECT season_id,match_id,'application_retry_exhausted',jsonb_build_array(id) FROM season_result_sources x WHERE x.id=src.id AND x.status='review' AND NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=x.season_id AND match_id=x.match_id AND state='open');blocked=blocked+1;
   END;
  END LOOP;
  done=NOT EXISTS(SELECT 1 FROM season_result_sources WHERE season_id=j.season_id AND status='pending');
 ELSIF j.kind='awards' THEN
  FOR e IN SELECT id FROM season_reward_entitlements WHERE season_id=j.season_id AND state='pending' AND retry_at<=clock_timestamp() ORDER BY id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
   BEGIN
    result=season_grant_entitlement(e.id);IF coalesce((result->>'granted')::boolean,false) THEN n=n+1;ELSE blocked=blocked+1;END IF;
   EXCEPTION WHEN OTHERS THEN UPDATE season_reward_entitlements SET attempts=attempts+1,last_error=left(SQLERRM,500),retry_at=clock_timestamp()+least(3600,power(2,attempts+1)::integer)*interval '1 second',state=CASE WHEN attempts>=7 THEN 'review' ELSE state END WHERE id=e.id;blocked=blocked+1;END;
  END LOOP;
  done=NOT EXISTS(SELECT 1 FROM season_reward_entitlements WHERE season_id=j.season_id AND state='pending');
  -- Delivery state is derived from entitlement receipts; avoid upgrading the shared seal lock.
 END IF;
 -- Every effect above commits in the same transaction as its guarded checkpoint.
 UPDATE season_jobs SET state=CASE WHEN done THEN 'complete' ELSE 'pending' END,checkpoint=checkpoint+n,
  lease_owner=NULL,lease_expires_at=NULL,next_attempt_at=clock_timestamp()+interval '5 seconds',updated_at=clock_timestamp(),error=NULL WHERE id=j.id AND generation=p_generation AND lease_owner=p_owner;
 RETURN jsonb_build_object('processed',n,'blocked',blocked,'complete',done,'result',result);
END $$;
CREATE FUNCTION season_maintenance(p_owner text,p_limit integer DEFAULT 20) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s record;j jsonb;r jsonb;n integer=0;
BEGIN
 UPDATE season_control SET worker_heartbeat_at=clock_timestamp() WHERE singleton;
 UPDATE seasons SET lifecycle='settling',revision=revision+1 WHERE schema_version=1 AND lifecycle='active' AND end_date<=clock_timestamp();
 INSERT INTO season_jobs(season_id,kind,next_attempt_at)
 SELECT id,'lifecycle',start_date FROM seasons WHERE schema_version=1 AND lifecycle='scheduled'
 ON CONFLICT(season_id,kind) DO UPDATE SET state=CASE WHEN season_jobs.state='complete' THEN 'pending' ELSE season_jobs.state END;
 INSERT INTO season_jobs(season_id,kind) SELECT DISTINCT season_id,'apply' FROM season_result_sources WHERE status='pending'
 ON CONFLICT(season_id,kind) DO UPDATE SET state=CASE WHEN season_jobs.state='complete' THEN 'pending' ELSE season_jobs.state END;
 INSERT INTO season_jobs(season_id,kind) SELECT DISTINCT season_id,'awards' FROM season_reward_entitlements WHERE state='pending'
 ON CONFLICT(season_id,kind) DO UPDATE SET state=CASE WHEN season_jobs.state='complete' THEN 'pending' ELSE season_jobs.state END;
 -- Expiry creates a review blocker, never an invented forfeit or deletion.
 WITH expired AS(SELECT id FROM season_match_admissions WHERE status IN('reserved','started') AND completion_deadline<clock_timestamp() ORDER BY completion_deadline LIMIT 50 FOR UPDATE SKIP LOCKED),
 held AS(UPDATE season_match_admissions a SET status='review',terminal_reason='deadline_without_evidence' FROM expired e WHERE a.id=e.id RETURNING a.*)
 INSERT INTO season_cases(season_id,match_id,reason,evidence) SELECT season_id,match_id,'deadline_without_evidence',jsonb_build_array(id) FROM held;
 j=season_claim_job(p_owner);
 IF j IS NOT NULL THEN
  BEGIN r=season_run_job((j->>'id')::uuid,p_owner,(j->>'generation')::integer,p_limit);n=coalesce((r->>'processed')::integer,0);
  EXCEPTION WHEN OTHERS THEN UPDATE season_jobs SET state=CASE WHEN attempts>=8 THEN 'review' ELSE 'retry' END,error=left(SQLERRM,500),lease_owner=NULL,lease_expires_at=NULL,next_attempt_at=clock_timestamp()+least(3600,power(2,attempts)::integer)*interval '1 second',updated_at=clock_timestamp() WHERE id=(j->>'id')::uuid AND generation=(j->>'generation')::integer AND lease_owner=p_owner;END;
 END IF;
 FOR s IN SELECT id FROM seasons WHERE schema_version=1 AND lifecycle='settling'
  AND NOT EXISTS(SELECT 1 FROM season_match_admissions WHERE season_id=seasons.id AND status NOT IN('applied','excluded','cancelled'))
  AND NOT EXISTS(SELECT 1 FROM season_cases WHERE season_id=seasons.id AND state='open') LIMIT 1 LOOP
  BEGIN PERFORM season_finalize(s.id);EXCEPTION WHEN OTHERS THEN UPDATE season_jobs SET error=left(SQLERRM,500),updated_at=clock_timestamp() WHERE season_id=s.id AND kind='lifecycle';END;
 END LOOP;
 DELETE FROM season_board_snapshots WHERE id IN(SELECT id FROM season_board_snapshots WHERE expires_at<clock_timestamp() ORDER BY expires_at LIMIT 20);
 DELETE FROM season_previews WHERE id IN(SELECT id FROM season_previews WHERE expires_at<clock_timestamp()-interval '1 day' ORDER BY expires_at LIMIT 20);
 RETURN jsonb_build_object('processed',n,'job',r,'serverNowMs',season_ms(clock_timestamp()));
END $$;
