-- Each worker stage commits its business changes and its health report
-- together. A committed retry or operator review keeps its diagnostics.
CREATE TABLE season_worker_stages (
 stage text PRIMARY KEY,
 attempted_at timestamptz,
 succeeded_at timestamptz,
 last_error text
);
INSERT INTO season_worker_stages(stage) VALUES ('settlement'),('championships'),('delivery'),('recurrence'),('reminders');

-- Surface caught job errors without rolling back their durable retry records.
DO $$
DECLARE d text; updated text;
BEGIN
 d=pg_get_functiondef('season_maintenance(text,integer)'::regprocedure);
 updated=replace(d,'n integer=0;', 'n integer=0; failure text;');
 updated=replace(updated,'UPDATE season_jobs SET state=CASE WHEN consecutive_failures', 'failure=SQLERRM; UPDATE season_jobs SET state=CASE WHEN consecutive_failures');
 updated=replace(updated,'EXCEPTION WHEN OTHERS THEN UPDATE season_jobs SET error=', 'EXCEPTION WHEN OTHERS THEN failure=SQLERRM; UPDATE season_jobs SET error=');
 updated=replace(updated,'''processed'',n,''job'',r','''error'',failure,''processed'',n,''job'',r');
 IF updated=d OR position('''error'',failure' in updated)=0 THEN RAISE EXCEPTION 'Unexpected season maintenance definition';END IF;
 EXECUTE updated;
 d=pg_get_functiondef('season_series_tick(uuid)'::regprocedure);
 updated=replace(d,'RETURN jsonb_build_object(''processed'',true,''seasonId'',sid);','RETURN jsonb_build_object(''processed'',true,''seasonId'',sid,''error'',err);');
 IF updated=d THEN RAISE EXCEPTION 'Unexpected series tick definition'; END IF;
 EXECUTE updated;
END $$;

CREATE OR REPLACE FUNCTION season_series_maintenance(p_limit integer DEFAULT 1) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s record; n integer=0; failure text; result jsonb;
BEGIN
 FOR s IN SELECT id FROM season_series WHERE NOT paused AND next_attempt_at<=clock_timestamp()
  ORDER BY next_attempt_at,id LIMIT greatest(1,least(p_limit,3)) FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   result=season_series_tick(s.id);
   IF result->>'error' IS NULL THEN n=n+1; ELSE failure=result->>'error'; END IF;
  EXCEPTION WHEN OTHERS THEN
   failure=SQLERRM;
   UPDATE season_series SET status='blocked',reason=left(failure,500),next_attempt_at=clock_timestamp()+interval '1 minute',updated_at=clock_timestamp() WHERE id=s.id;
  END;
 END LOOP;
 RETURN jsonb_build_object('processed',n,'error',failure);
END $$;

CREATE OR REPLACE FUNCTION season_online_championship_maintenance(p_limit integer DEFAULT 5,p_admissions boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE event record; processed integer=0; failure text;
BEGIN
 FOR event IN SELECT id FROM season_championships WHERE config->>'delivery'='online' AND state NOT IN('draft','completed','cancelled')
  ORDER BY automation_checked_at NULLS FIRST,created_at LIMIT least(greatest(p_limit,1),10) LOOP
  BEGIN
   PERFORM season_online_championship_tick(event.id,p_admissions);
   IF EXISTS(SELECT 1 FROM season_championships WHERE id=event.id AND automation_reason='service_unavailable') THEN
    failure='Championship handoff requires a service retry';
   ELSE processed=processed+1; END IF;
  EXCEPTION WHEN OTHERS THEN
   failure=SQLERRM;
   UPDATE season_championships SET automation_checked_at=now(),automation_reason='service_unavailable' WHERE id=event.id AND state NOT IN('completed','cancelled');
   RAISE WARNING 'Online final % maintenance deferred: %',event.id,SQLERRM;
  END;
 END LOOP;
 RETURN jsonb_build_object('processed',processed,'error',failure);
END $$;

CREATE FUNCTION season_run_worker_stage(p_stage text,p_owner text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE result jsonb; failure text; admissions boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM season_worker_stages WHERE stage=p_stage) THEN RAISE EXCEPTION 'Unknown season worker stage'; END IF;
 PERFORM 1 FROM season_worker_stages WHERE stage=p_stage FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('busy',true); END IF;
 BEGIN
  CASE p_stage
   WHEN 'settlement' THEN result=season_maintenance(p_owner,15);
   WHEN 'delivery' THEN result=jsonb_build_object('delivered',season_deliver_outbox(15));
   WHEN 'recurrence' THEN result=season_series_maintenance(1);
   WHEN 'reminders' THEN result=jsonb_build_object('count',season_championship_remind(20));
   WHEN 'championships' THEN
    SELECT (config_value#>>'{}')::boolean INTO admissions FROM game_config WHERE config_key='competition_admissions_enabled';
    result=season_online_championship_maintenance(3,coalesce(admissions,true));
  END CASE;
  failure=result->>'error';
 EXCEPTION WHEN OTHERS THEN failure=SQLERRM;
 END;
 UPDATE season_worker_stages SET attempted_at=clock_timestamp(),last_error=left(failure,500),
  succeeded_at=CASE WHEN failure IS NULL THEN clock_timestamp() ELSE succeeded_at END WHERE stage=p_stage;
 RETURN jsonb_build_object('result',result,'error',failure);
END $$;
