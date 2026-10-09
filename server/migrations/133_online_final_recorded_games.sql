-- Completed series intentionally release their active runtime ID. Use the
-- atomically accepted game count and completed, non-forfeit record as evidence.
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
