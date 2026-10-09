-- Resolve a rejected entrant before the linked bracket starts without opening
-- registration, replacing the frozen roster or rewriting the published rules.
CREATE FUNCTION season_online_disqualify_before_start(p_tournament uuid,p_participant uuid,p_reason text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE; t tournaments%ROWTYPE; p tournament_participants%ROWTYPE;
BEGIN
 SELECT * INTO c FROM season_championships WHERE tournament_id=p_tournament;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM id FROM seasons WHERE id=c.season_id FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended('championship-season:'||c.season_id::text,0));
 SELECT * INTO c FROM season_championships WHERE id=c.id FOR UPDATE;
 SELECT * INTO t FROM tournaments WHERE id=p_tournament FOR UPDATE;
 IF t.status NOT IN('upcoming','registration') OR c.state<>'check_in' THEN RETURN false; END IF;
 SELECT * INTO p FROM tournament_participants WHERE id=p_participant AND tournament_id=t.id FOR UPDATE;
 IF NOT FOUND OR p.status<>'registered' OR p.is_bot THEN RAISE EXCEPTION 'CHAMPIONSHIP_REGISTERED_ENTRANT_REQUIRED'; END IF;
 UPDATE tournament_participants SET status='disqualified',eliminated_at=now() WHERE id=p.id;
 UPDATE season_championship_candidates SET review='disqualified',invitation='disqualified',review_reason=left(p_reason,1000),revision=revision+1
  WHERE championship_id=c.id AND user_id=p.user_id;
 IF c.automation_reason='entrant_review' AND NOT EXISTS(SELECT 1 FROM tournament_participants a WHERE a.tournament_id=t.id AND a.status='registered' AND NOT season_account_eligible(a.user_id)) THEN
  UPDATE season_championships SET automation_reason=NULL WHERE id=c.id;
 END IF;
 RETURN true;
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
  IF c.automation_reason IS DISTINCT FROM 'source_changed' THEN
   INSERT INTO season_championship_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data)
    VALUES(s.id,gen_random_uuid(),actor,'automation','Source correction paused the online final',before_doc,season_championship_overview(s.id,actor,true));
  END IF;
  RETURN jsonb_build_object('reason','source_changed');
 END IF;
 IF c.tournament_id IS NOT NULL THEN
  UPDATE season_championship_candidates a SET review='disqualified',invitation='disqualified',review_reason='Disqualified in the linked tournament',revision=a.revision+1
   FROM tournament_participants p WHERE a.championship_id=c.id AND p.tournament_id=t.id AND p.user_id=a.user_id AND p.status='disqualified' AND a.review<>'disqualified';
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
