-- Explicit withdrawals and disqualifications resolve unfinished series without
-- replacing people or modifying already accepted games.
CREATE FUNCTION tournament_operations_departure(p_event uuid,p_participant uuid,p_status text,p_actor uuid,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; p tournament_participants%ROWTYPE; m tournament_matches%ROWTYPE;
 opponent uuid; opponent_status text; result jsonb; req jsonb; op uuid; runtimes jsonb;
BEGIN
 SELECT * INTO STRICT e FROM tournaments WHERE id=p_event FOR UPDATE;
 PERFORM 1 FROM tournament_operations WHERE tournament_id=p_event AND enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tournament operations unavailable'; END IF;
 SELECT * INTO STRICT p FROM tournament_participants WHERE id=p_participant AND tournament_id=p_event FOR UPDATE;
 IF p_status IS NULL OR p_status NOT IN('forfeited','disqualified') OR length(btrim(p_reason)) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Choose a departure decision and provide its reason'; END IF;
 IF e.status NOT IN('in_progress','paused') OR p.status IN('eliminated','winner','forfeited','disqualified') THEN RAISE EXCEPTION 'Only an active participant may leave a running event'; END IF;
 SELECT coalesce(jsonb_agg(nakama_match_id),'[]') INTO runtimes FROM tournament_matches
 WHERE tournament_id=p_event AND p.id IN(player1_participant_id,player2_participant_id) AND status='in_progress' AND nakama_match_id IS NOT NULL;
 UPDATE tournament_participants SET status=p_status,eliminated_at=now() WHERE id=p.id;
 FOR m IN SELECT * FROM tournament_matches WHERE tournament_id=p_event AND p.id IN(player1_participant_id,player2_participant_id)
   AND status IN('pending','ready','in_progress','tiebreak_pending') ORDER BY id FOR UPDATE LOOP
  opponent=CASE WHEN m.player1_participant_id=p.id THEN m.player2_participant_id ELSE m.player1_participant_id END;
  SELECT status INTO opponent_status FROM tournament_participants WHERE id=opponent;
  -- Fence any active game before deciding the unfinished series.
  UPDATE tournament_matches SET status=CASE WHEN player1_participant_id IS NOT NULL AND player2_participant_id IS NOT NULL THEN 'ready' ELSE 'pending' END,
    nakama_match_id=NULL,started_at=NULL,ready_player1=false,ready_player2=false,attempt_generation=attempt_generation+1 WHERE id=m.id;
  IF opponent IS NOT NULL AND opponent_status NOT IN('disqualified','forfeited','eliminated') THEN
   op=gen_random_uuid();
   req=jsonb_build_object('tournamentId',p_event,'operationId',op,'expectedRevision',(SELECT revision FROM tournament_operations WHERE tournament_id=p_event),
    'reason',p_reason,'data',jsonb_build_object('matchId',m.id,'winnerSlot',CASE WHEN opponent=m.player1_participant_id THEN 1 ELSE 2 END));
   result=tournament_operations_adjudicate(p_actor,NULL,true,req,encode(digest(req::text,'sha256'),'hex'));
   UPDATE tournament_matches SET forfeit_reason=p_status||': '||p_reason WHERE id=m.id;
  ELSIF opponent IS NOT NULL THEN
   INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
   VALUES(p_event,m.id,'00000000-0000-0000-0000-000000000000','attendance','Both assigned participants are unavailable. A referee must review the branch before it can advance.') ON CONFLICT DO NOTHING;
  END IF;
 END LOOP;
 PERFORM tournament_operations_notice(p_event,'departure:'||p.id::text||':'||p_status,'participant',jsonb_build_object('reason',p_reason,'participantId',p.id,'status',p_status));
 RETURN jsonb_build_object('runtimeIds',runtimes);
END $$;

-- Pending double-elimination destinations may be populated after a departure.
-- The scheduler settles those series once both slots are assigned.
CREATE FUNCTION tournament_operations_settle_departures(p_limit integer DEFAULT 50) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE candidate record; m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; p1 text; p2 text; req jsonb; op uuid; n integer=0;
BEGIN
 FOR candidate IN SELECT m.id,m.tournament_id FROM tournament_matches m JOIN tournaments t ON t.id=m.tournament_id
  JOIN tournament_operations o ON o.tournament_id=m.tournament_id AND o.enabled
  JOIN tournament_participants p1 ON p1.id=m.player1_participant_id JOIN tournament_participants p2 ON p2.id=m.player2_participant_id
  WHERE t.status='in_progress' AND m.status IN('pending','ready','tiebreak_pending')
  AND(p1.status IN('forfeited','disqualified') OR p2.status IN('forfeited','disqualified'))
  AND NOT EXISTS(SELECT 1 FROM tournament_cases WHERE match_id=m.id AND status='open')
  ORDER BY m.tournament_id,m.id LIMIT greatest(1,least(p_limit,200)) LOOP
  PERFORM 1 FROM tournaments WHERE id=candidate.tournament_id FOR UPDATE;
  SELECT * INTO o FROM tournament_operations WHERE tournament_id=candidate.tournament_id FOR UPDATE;
  SELECT * INTO m FROM tournament_matches WHERE id=candidate.id FOR UPDATE;
  IF m.status NOT IN('pending','ready','tiebreak_pending') THEN CONTINUE; END IF;
  SELECT status INTO p1 FROM tournament_participants WHERE id=m.player1_participant_id;
  SELECT status INTO p2 FROM tournament_participants WHERE id=m.player2_participant_id;
  IF p1 IN('forfeited','disqualified') AND p2 IN('forfeited','disqualified') THEN
   INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
   VALUES(m.tournament_id,m.id,'00000000-0000-0000-0000-000000000000','attendance','Both assigned participants have left the event. Review this branch before advancement.') ON CONFLICT DO NOTHING;
   IF FOUND THEN UPDATE tournament_operations SET revision=revision+1 WHERE tournament_id=m.tournament_id; END IF;
  ELSIF (p1 IN('forfeited','disqualified')) IS DISTINCT FROM (p2 IN('forfeited','disqualified')) THEN
   IF m.status='pending' THEN UPDATE tournament_matches SET status='ready' WHERE id=m.id; END IF;
   op=gen_random_uuid();
   req=jsonb_build_object('tournamentId',m.tournament_id,'operationId',op,'expectedRevision',(SELECT revision FROM tournament_operations WHERE tournament_id=m.tournament_id),
    'reason','Participant previously left the event; unfinished series awarded to the remaining player',
    'data',jsonb_build_object('matchId',m.id,'winnerSlot',CASE WHEN p1 IN('forfeited','disqualified') THEN 2 ELSE 1 END));
   PERFORM tournament_operations_adjudicate('00000000-0000-0000-0000-000000000000',NULL,true,req,encode(digest(req::text,'sha256'),'hex'));
   n=n+1;
  END IF;
 END LOOP;
 RETURN n;
END $$;
