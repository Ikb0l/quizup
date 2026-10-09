-- Use distinct table aliases and PL/pgSQL variables in periodic departure settlement.
CREATE OR REPLACE FUNCTION tournament_operations_settle_departures(p_limit integer DEFAULT 50) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE candidate record; m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; p1 text; p2 text; req jsonb; op uuid; n integer=0;
BEGIN
 FOR candidate IN SELECT game.id,game.tournament_id FROM tournament_matches game JOIN tournaments event ON event.id=game.tournament_id
  JOIN tournament_operations event_ops ON event_ops.tournament_id=game.tournament_id AND event_ops.enabled
  JOIN tournament_participants entrant1 ON entrant1.id=game.player1_participant_id JOIN tournament_participants entrant2 ON entrant2.id=game.player2_participant_id
  WHERE event.status='in_progress' AND game.status IN('pending','ready','tiebreak_pending')
  AND(entrant1.status IN('forfeited','disqualified') OR entrant2.status IN('forfeited','disqualified'))
  AND NOT EXISTS(SELECT 1 FROM tournament_cases WHERE match_id=game.id AND status='open')
  ORDER BY game.tournament_id,game.id LIMIT greatest(1,least(p_limit,200)) LOOP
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
