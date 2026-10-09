-- Queue once per pairing and schedule, with individual match overrides included.
-- -1 identifies an unmanaged event, where the original notification flow remains.
CREATE FUNCTION tournament_operations_schedule_notices(p_match uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; gate jsonb; key text; body jsonb; n integer=0; opens timestamptz; closes timestamptz;
BEGIN
 SELECT * INTO m FROM tournament_matches WHERE id=p_match;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=m.tournament_id AND enabled;
 IF NOT FOUND THEN RETURN -1; END IF;
 IF m.status<>'ready' OR m.player1_participant_id IS NULL OR m.player2_participant_id IS NULL THEN RETURN 0; END IF;
 gate=tournament_match_admission(m.id);opens=(gate->>'opensAt')::timestamptz;closes=(gate->>'closesAt')::timestamptz;
 IF opens IS NULL OR closes<=now() OR gate->>'state' IN('held','disputed','participant_unavailable') THEN RETURN 0; END IF;
 key=m.id::text||':'||m.attempt_generation||':'||coalesce(m.ready_at::text,'')||':'||(gate->>'opensAt');
 body=jsonb_build_object('opensAt',gate->>'opensAt','closesAt',gate->>'closesAt','timezone',o.policy->>'timezone','roundNumber',m.round_number,'bracketType',m.bracket_type);
 n=n+tournament_operations_notice(m.tournament_id,'pairing:'||key,'pairing',body,m.id);
 IF (o.policy->>'checkinMinutes')::integer>0 THEN
  n=n+tournament_operations_notice(m.tournament_id,'checkin:'||key,'checkin',body||jsonb_build_object('date',(opens AT TIME ZONE(o.policy->>'timezone'))::date),m.id,opens-make_interval(mins=>(o.policy->>'checkinMinutes')::integer));
 END IF;
 n=n+tournament_operations_notice(m.tournament_id,'open:'||key,'window_open',body,m.id,opens);
 RETURN n;
END $$;
CREATE INDEX tournament_operations_provider_due ON tournament_operations_outbox(telegram_next_attempt_at,id)
 WHERE delivered_at IS NOT NULL AND cancelled_at IS NULL AND telegram_status='pending';
