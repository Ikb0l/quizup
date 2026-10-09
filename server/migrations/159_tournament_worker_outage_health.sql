-- Repeated failed ticks must not conceal an outage from deadline protection.
CREATE OR REPLACE FUNCTION tournament_operations_maintenance(p_limit integer DEFAULT 50) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE previous timestamptz; e record; candidate record; o tournament_operations%ROWTYPE; m tournament_matches%ROWTYPE;
 gate jsonb; deadline timestamptz; req jsonb; op uuid; system_actor uuid='00000000-0000-0000-0000-000000000000';
 held integer=0; rulings integer=0; cases integer=0; delivered integer=0; reminder integer=0; notice record; err text;
BEGIN
 SELECT least(last_seen_at,coalesce(last_success_at,last_seen_at)) INTO previous FROM tournament_operations_heartbeat WHERE id=true FOR UPDATE;
 UPDATE tournament_operations_heartbeat SET last_seen_at=now() WHERE id=true;
 FOR e IN SELECT t.id FROM tournaments t JOIN tournament_operations event_ops ON event_ops.tournament_id=t.id
  WHERE event_ops.enabled AND t.status IN('in_progress','paused') AND event_ops.outage_at IS NULL 
   AND now()-greatest(previous,event_ops.created_at)>make_interval(secs=>(event_ops.policy->>'outageSeconds')::integer) ORDER BY t.id LOOP
  PERFORM 1 FROM tournaments WHERE id=e.id FOR UPDATE;
  UPDATE tournament_operations SET outage_at=greatest(previous,created_at),held_reason='Service interruption: review deadlines before resuming',revision=revision+1 WHERE tournament_id=e.id AND outage_at IS NULL;
  held=held+1;
  PERFORM tournament_operations_notice(e.id,'outage:'||previous::text,'outage',jsonb_build_object('since',previous));
 END LOOP;
 FOR candidate IN SELECT games.id,games.tournament_id FROM tournament_matches games JOIN tournaments t ON t.id=games.tournament_id
  JOIN tournament_operations event_ops ON event_ops.tournament_id=t.id
  WHERE event_ops.enabled AND t.status='in_progress' AND games.status='ready' AND event_ops.held_reason IS NULL AND event_ops.outage_at IS NULL AND games.operations_hold IS NULL
  AND tournament_match_admission(games.id)->>'state' IN('ready','deadline_passed')
  AND least((tournament_match_admission(games.id)->>'closesAt')::timestamptz, greatest(games.ready_at,(tournament_match_admission(games.id)->>'opensAt')::timestamptz)+make_interval(mins=>(event_ops.policy->>'noShowMinutes')::integer))<=now()
  ORDER BY games.ready_at NULLS LAST,games.id LIMIT greatest(1,least(p_limit,200)) LOOP
  PERFORM 1 FROM tournaments WHERE id=candidate.tournament_id FOR UPDATE;
  SELECT * INTO o FROM tournament_operations WHERE tournament_id=candidate.tournament_id FOR UPDATE;
  SELECT * INTO m FROM tournament_matches WHERE id=candidate.id FOR UPDATE;
  IF m.status<>'ready' THEN CONTINUE; END IF;
  gate=tournament_match_admission(m.id);
  IF gate->>'state' NOT IN('ready','deadline_passed') THEN CONTINUE; END IF;
  deadline=least((gate->>'closesAt')::timestamptz,greatest(m.ready_at,(gate->>'opensAt')::timestamptz)+make_interval(mins=>(o.policy->>'noShowMinutes')::integer));
  IF deadline IS NULL OR deadline>now() THEN CONTINUE; END IF;
  IF (gate->>'closesAt')::timestamptz<=greatest(m.ready_at,(gate->>'opensAt')::timestamptz) THEN
   INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
    VALUES(m.tournament_id,m.id,system_actor,'technical','The playing window ended before this series became available. Reschedule it without an attendance penalty.') ON CONFLICT DO NOTHING;
   IF FOUND THEN UPDATE tournament_operations SET revision=revision+1 WHERE tournament_id=m.tournament_id; cases=cases+1; END IF;
  ELSIF m.ready_player1 IS DISTINCT FROM m.ready_player2 THEN
   op=gen_random_uuid();
   req=jsonb_build_object('operationId',op,'tournamentId',m.tournament_id,'expectedRevision',o.revision,'reason','Attendance deadline passed; one player was ready',
    'data',jsonb_build_object('matchId',m.id,'winnerSlot',CASE WHEN m.ready_player1 THEN 1 ELSE 2 END,'player1Score',0,'player2Score',0));
   PERFORM tournament_operations_adjudicate(system_actor,NULL,true,req,encode(digest(req::text,'sha256'),'hex'));rulings=rulings+1;
  ELSE
   INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
    VALUES(m.tournament_id,m.id,system_actor,CASE WHEN m.ready_player1 THEN 'technical' ELSE 'attendance' END,
    CASE WHEN m.ready_player1 THEN 'Both players were ready but a game did not start. Review the runtime before replaying.' ELSE 'Both players missed the attendance deadline. A referee must review; seeding does not decide the winner.' END) ON CONFLICT DO NOTHING;
   IF FOUND THEN UPDATE tournament_operations SET revision=revision+1 WHERE tournament_id=m.tournament_id; cases=cases+1; END IF;
  END IF;
 END LOOP;
 -- Per-match schedules include individual overrides and protect future pairings.
 FOR candidate IN SELECT games.id FROM tournament_matches games JOIN tournaments t ON t.id=games.tournament_id
  JOIN tournament_operations event_ops ON event_ops.tournament_id=t.id
  WHERE event_ops.enabled AND t.status='in_progress' AND games.status='ready'
   AND event_ops.held_reason IS NULL AND event_ops.outage_at IS NULL AND games.operations_hold IS NULL
   AND tournament_match_admission(games.id)->>'state' IN('ready','scheduled','rest','appeal_window')
   AND NOT EXISTS(SELECT 1 FROM tournament_operations_outbox queued WHERE queued.tournament_id=games.tournament_id
    AND queued.dedupe_key LIKE 'pairing:'||tournament_operations_schedule_key(games.id)||'%' AND queued.cancelled_at IS NULL)
  ORDER BY games.ready_at NULLS LAST,games.id LIMIT greatest(1,least(p_limit,200)) LOOP
  reminder=reminder+tournament_operations_schedule_notices(candidate.id);
 END LOOP;
 -- Cancel queued reminders when a match is held, finished, or rescheduled.
 UPDATE tournament_operations_outbox queued SET cancelled_at=now()
  FROM tournament_matches games WHERE queued.body->>'matchId'=games.id::text AND queued.cancelled_at IS NULL
   AND queued.kind IN('pairing','checkin','window_open')
   AND(games.status<>'ready' OR games.operations_hold IS NOT NULL
    OR queued.body->>'opensAt' IS DISTINCT FROM tournament_match_admission(games.id)->>'opensAt'
    OR tournament_match_admission(games.id)->>'state' IN('held','disputed','deadline_passed','participant_unavailable'));
 UPDATE notifications n SET expires_at=least(coalesce(n.expires_at,now()),now()) FROM tournament_operations_outbox cancelled WHERE cancelled.id=n.id AND cancelled.cancelled_at IS NOT NULL AND(n.expires_at IS NULL OR n.expires_at>now());
 -- Database inbox delivery is exactly once; provider delivery is tracked separately.
 FOR notice IN SELECT * FROM tournament_operations_outbox WHERE delivered_at IS NULL AND cancelled_at IS NULL AND due_at<=now()
  ORDER BY due_at,id LIMIT greatest(1,least(p_limit,200)) FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   INSERT INTO notifications(id,user_id,type,title,body,data,action_url)
   VALUES(notice.id,notice.user_id,'admin_message',
    CASE notice.kind WHEN 'pairing' THEN 'Tournament match scheduled' WHEN 'window_open' THEN 'Tournament playing window open' WHEN 'checkin' THEN 'Tournament check-in' WHEN 'replay' THEN 'Tournament replay scheduled' WHEN 'publication' THEN 'Tournament results'
     WHEN 'outage' THEN 'Tournament temporarily held' WHEN 'cancel' THEN 'Tournament cancelled' ELSE 'Tournament update' END,
    coalesce(notice.body->>'message',notice.body->>'reason','Open your tournament for the latest schedule and details.'),
    notice.body||jsonb_build_object('operationsKind',notice.kind),'/tournament/'||notice.tournament_id::text||'?tab=schedule') ON CONFLICT(id) DO NOTHING;
   UPDATE notifications SET expires_at=(notice.body->>'closesAt')::timestamptz WHERE id=notice.id AND notice.kind IN('pairing','checkin','window_open');
   UPDATE tournament_operations_outbox SET delivered_at=now(),attempts=attempts+1,last_error=NULL WHERE id=notice.id;
   delivered=delivered+1;
  EXCEPTION WHEN others THEN
   GET STACKED DIAGNOSTICS err=MESSAGE_TEXT;
   UPDATE tournament_operations_outbox SET attempts=attempts+1,last_error=left(err,500),due_at=now()+interval '1 minute' WHERE id=notice.id;
  END;
 END LOOP;
 RETURN jsonb_build_object('heldEvents',held,'adjudications',rulings,'newCases',cases,'reminders',reminder,'delivered',delivered);
END $$;
