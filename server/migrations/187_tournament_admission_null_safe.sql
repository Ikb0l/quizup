-- Admission is a read gate, not an invariant check. A transiently missing match
-- must not abort tournament list/action queries with SQLSTATE P0002.
CREATE OR REPLACE FUNCTION tournament_match_admission(p_match uuid,p_user uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; w tournament_round_windows%ROWTYPE; starts timestamptz; ends timestamptz; rest_until timestamptz; state text='ready'; event_status text;
BEGIN
 SELECT * INTO m FROM tournament_matches WHERE id=p_match;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=m.tournament_id;
 IF NOT FOUND OR NOT o.enabled THEN RETURN jsonb_build_object('state','legacy'); END IF;
 SELECT status INTO event_status FROM tournaments WHERE id=m.tournament_id;
 SELECT * INTO w FROM tournament_round_windows WHERE tournament_id=m.tournament_id AND bracket_type=m.bracket_type
  AND round_number=m.round_number AND final_number=CASE WHEN m.bracket_type='grand_final' THEN m.match_number ELSE 0 END;
 starts=coalesce(m.window_opens_at,w.opens_at); ends=coalesce(m.window_closes_at,w.closes_at);
 SELECT max(tm.completed_at)+make_interval(mins=>(o.policy->>'restMinutes')::integer) INTO rest_until FROM tournament_matches tm
 WHERE tm.tournament_id=m.tournament_id AND tm.id<>m.id AND tm.status IN('completed','forfeit')
 AND (tm.player1_participant_id IN(m.player1_participant_id,m.player2_participant_id) OR tm.player2_participant_id IN(m.player1_participant_id,m.player2_participant_id));
 IF m.status='in_progress' AND m.operations_hold IS NULL AND event_status IN('in_progress','paused') THEN state='in_progress';
 ELSIF event_status<>'in_progress' THEN state=event_status;
 ELSIF EXISTS(SELECT 1 FROM tournament_participants p WHERE p.id IN(m.player1_participant_id,m.player2_participant_id) AND p.status IN('forfeited','disqualified','eliminated')) THEN state='participant_unavailable';
 ELSIF o.held_reason IS NOT NULL OR o.outage_at IS NOT NULL OR m.operations_hold IS NOT NULL OR w.held_reason IS NOT NULL THEN state='held';
 ELSIF EXISTS(SELECT 1 FROM tournament_cases c WHERE c.status='open' AND c.kind IN('dispute','technical','attendance') AND (c.match_id=m.id OR c.match_id IN(SELECT id FROM tournament_operations_upstream(m.id)))) THEN state='disputed';
 ELSIF EXISTS(SELECT 1 FROM tournament_matches a WHERE a.id IN(SELECT id FROM tournament_operations_upstream(m.id)) AND a.appeal_until>now()) THEN state='appeal_window';
 ELSIF starts IS NULL OR ends IS NULL THEN state='unscheduled';
 ELSIF now()<starts THEN state='scheduled';
 ELSIF now()>=ends THEN state='deadline_passed';
 ELSIF rest_until>now() THEN state='rest';
 ELSIF m.status NOT IN('ready','in_progress') THEN state=m.status;
 ELSIF p_user IS NOT NULL AND (o.policy->>'checkinMinutes')::integer>0
  AND NOT EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=m.tournament_id AND p.user_id=p_user AND p.is_bot)
  AND NOT EXISTS(SELECT 1 FROM tournament_day_checkins c
  WHERE c.tournament_id=m.tournament_id AND c.user_id=p_user AND c.local_date=(starts AT TIME ZONE (o.policy->>'timezone'))::date) THEN state='checkin_required';
 ELSIF EXISTS(SELECT 1 FROM tournament_matches other JOIN tournament_participants p1 ON p1.id=other.player1_participant_id
  LEFT JOIN tournament_participants p2 ON p2.id=other.player2_participant_id WHERE other.id<>m.id AND other.status='in_progress'
  AND EXISTS(SELECT 1 FROM tournament_participants mine WHERE mine.id IN(m.player1_participant_id,m.player2_participant_id) AND mine.user_id IN(p1.user_id,p2.user_id))) THEN state='player_busy';
 END IF;
 RETURN jsonb_build_object('state',state,'opensAt',starts,'closesAt',ends,'restUntil',rest_until,'checkinAt',starts-make_interval(mins=>(o.policy->>'checkinMinutes')::integer),
  'timezone',o.policy->>'timezone','reason',coalesce(m.operations_hold,w.held_reason,o.held_reason),'revision',m.operations_revision);
END $$;
