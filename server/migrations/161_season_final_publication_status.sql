-- Distinguish automatic appeal settlement from organizer review and reflect operational holds.
CREATE OR REPLACE FUNCTION season_championship_overview(p_season uuid,p_user uuid,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb; c season_championships%ROWTYPE; t tournaments%ROWTYPE; stage text; reason text; entrants integer;
BEGIN
 result=season_championship_base_overview(p_season,p_user,p_admin);
 SELECT * INTO c FROM season_championships WHERE season_id=p_season AND(p_admin OR state<>'draft');
 IF c.config->>'delivery' IS DISTINCT FROM 'online' THEN RETURN result; END IF;
 IF NOT p_admin THEN result=result#-'{config,online,questionPoolIds}'#-'{config,online,topicKey}'; END IF;
 SELECT * INTO t FROM tournaments WHERE id=c.tournament_id;
 SELECT count(*) INTO entrants FROM season_championship_candidates WHERE championship_id=c.id AND review='verified' AND invitation IN('accepted','checked_in');
 reason=c.automation_reason;
 IF c.state NOT IN('completed','cancelled') AND c.outcome_revision IS NOT NULL AND c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=c.season_id) THEN reason='source_changed'; END IF;
 stage=CASE WHEN c.state='cancelled' OR t.status='cancelled' THEN 'cancelled' WHEN c.state='completed' THEN 'completed'
  WHEN reason IS NOT NULL THEN 'attention' WHEN t.status='paused' OR EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=t.id AND enabled AND(held_reason IS NOT NULL OR outage_at IS NOT NULL)) THEN 'paused' WHEN EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=t.id AND enabled AND publication_state='provisional') THEN CASE WHEN c.config#>>'{online,resultsMode}'='review' THEN 'results_review' ELSE 'results_pending' END WHEN t.status='in_progress' THEN 'playing'
  WHEN t.status='completed' AND EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=t.id AND enabled) THEN 'results_pending'
  WHEN t.status='completed' AND c.config#>>'{online,resultsMode}'='review' THEN 'results_review' WHEN t.status='completed' THEN 'playing'
  WHEN c.tournament_id IS NOT NULL AND c.config#>>'{online,startMode}'='manual' THEN 'awaiting_start' WHEN c.tournament_id IS NOT NULL THEN 'scheduled' WHEN c.state='inviting' THEN 'inviting' ELSE 'waiting_for_season' END;
 RETURN result||jsonb_build_object('online',jsonb_build_object('tournamentId',c.tournament_id,'status',stage,'tournamentStatus',t.status,
  'calendar',CASE WHEN p_admin AND c.tournament_id IS NULL THEN season_championship_calendar(c.config) END,'entrants',entrants,'minimumEntrants',(c.config#>>'{online,minParticipants}')::integer,'reason',reason));
END $$;
