CREATE FUNCTION tournament_operations_recovery_plan(p_event uuid,p_minutes integer,p_asof timestamptz DEFAULT now()) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE o tournament_operations%ROWTYPE; wave_row record; w tournament_round_windows%ROWTYPE; m tournament_matches%ROWTYPE;
 starts timestamptz; ends timestamptz; previous_end timestamptz; previous_day date; next_day date; today_count integer=0;
 windows jsonb='[]'; matches jsonb='[]'; body jsonb; duration integer; match_start timestamptz; match_end timestamptz;
BEGIN
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=p_event AND enabled;
 IF p_minutes IS NULL OR p_minutes NOT BETWEEN 0 AND 20160 THEN RAISE EXCEPTION 'Choose a deadline extension of 0–20160 minutes'; END IF;
 IF p_asof>now()+interval '1 second' OR p_asof<now()-interval '10 minutes' THEN RAISE EXCEPTION 'Recovery preview expired; review the calendar again'; END IF;
 IF o.outage_at IS NOT NULL AND make_interval(mins=>p_minutes)<p_asof-o.outage_at THEN RAISE EXCEPTION 'Extension must cover the full outage'; END IF;
 FOR wave_row IN SELECT rw.wave,min(rw.opens_at) opens_at,max(rw.closes_at-rw.opens_at) duration
  FROM tournament_round_windows rw WHERE rw.tournament_id=p_event AND(
   EXISTS(SELECT 1 FROM tournament_matches game WHERE game.tournament_id=p_event AND game.bracket_type=rw.bracket_type AND game.round_number=rw.round_number
    AND(rw.final_number=0 OR game.match_number=rw.final_number) AND game.status NOT IN('completed','forfeit','bye'))
   OR NOT EXISTS(SELECT 1 FROM tournament_matches game WHERE game.tournament_id=p_event AND game.bracket_type=rw.bracket_type AND game.round_number=rw.round_number AND(rw.final_number=0 OR game.match_number=rw.final_number)))
  GROUP BY rw.wave ORDER BY rw.wave LOOP
  duration=ceil(extract(epoch FROM wave_row.duration)/60)::integer;
  starts=tournament_operations_next_window(greatest(wave_row.opens_at+make_interval(mins=>p_minutes),p_asof+interval '5 minutes',previous_end+make_interval(mins=>(o.policy->>'restMinutes')::integer)),duration,o.policy);
  next_day=(starts AT TIME ZONE(o.policy->>'timezone'))::date;
  IF o.policy->>'mode'='multi_day' AND previous_day=next_day AND today_count>=(o.policy->>'roundsPerDay')::integer THEN
   starts=tournament_operations_next_window(((next_day+1)+(o.policy->>'dayStart')::time) AT TIME ZONE(o.policy->>'timezone'),duration,o.policy);
   next_day=(starts AT TIME ZONE(o.policy->>'timezone'))::date;
  END IF;
  IF next_day IS DISTINCT FROM previous_day THEN today_count=0; END IF;
  today_count=today_count+1;previous_day=next_day;ends=starts+make_interval(mins=>duration);previous_end=ends;
  FOR w IN SELECT * FROM tournament_round_windows WHERE tournament_id=p_event AND wave=wave_row.wave ORDER BY id LOOP
   windows=windows||jsonb_build_array(jsonb_build_object('id',w.id,'bracketType',w.bracket_type,'roundNumber',w.round_number,'finalNumber',w.final_number,'wave',w.wave,
    'previousOpensAt',w.opens_at,'previousClosesAt',w.closes_at,'opensAt',starts,'closesAt',ends,'checkinAt',starts-make_interval(mins=>(o.policy->>'checkinMinutes')::integer)));
   FOR m IN SELECT * FROM tournament_matches WHERE tournament_id=p_event AND bracket_type=w.bracket_type AND round_number=w.round_number
    AND(w.final_number=0 OR match_number=w.final_number) AND status NOT IN('completed','forfeit','bye') ORDER BY id LOOP
    match_start=starts;match_end=ends;
    IF m.window_opens_at IS NOT NULL AND m.window_opens_at>w.opens_at THEN
     match_start=tournament_operations_next_window(greatest(starts,m.window_opens_at+make_interval(mins=>p_minutes)),greatest(duration,ceil(extract(epoch FROM(m.window_closes_at-m.window_opens_at))/60)::integer),o.policy);
     match_end=match_start+greatest(make_interval(mins=>duration),m.window_closes_at-m.window_opens_at);
     previous_end=greatest(previous_end,match_end);
    END IF;
    matches=matches||jsonb_build_array(jsonb_build_object('id',m.id,'opensAt',match_start,'closesAt',match_end));
   END LOOP;
  END LOOP;
  -- A later individual override still counts toward that day's wave limit.
  next_day=(previous_end AT TIME ZONE(o.policy->>'timezone'))::date;
  IF next_day>previous_day THEN previous_day=next_day;today_count=1; END IF;
 END LOOP;
 body=jsonb_build_object('tournamentId',p_event,'revision',o.revision,'asOf',p_asof,'extendMinutes',p_minutes,'policy',o.policy,'windows',windows,'matches',matches);
 RETURN body||jsonb_build_object('impactHash',encode(digest(body::text,'sha256'),'hex'));
END $$;

CREATE FUNCTION tournament_operations_apply_recovery(p_event uuid,p_minutes integer,p_asof timestamptz,p_hash text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE plan jsonb; item jsonb;
BEGIN
 PERFORM 1 FROM tournaments WHERE id=p_event FOR UPDATE;
 plan=tournament_operations_recovery_plan(p_event,p_minutes,p_asof);
 IF p_hash IS NULL OR plan->>'impactHash' IS DISTINCT FROM p_hash THEN RAISE EXCEPTION 'Recovery schedule changed; preview again'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(plan->'windows') LOOP
  UPDATE tournament_round_windows SET opens_at=(item->>'opensAt')::timestamptz,closes_at=(item->>'closesAt')::timestamptz,
   checkin_at=(item->>'checkinAt')::timestamptz,revision=revision+1 WHERE id=(item->>'id')::uuid;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(plan->'matches') LOOP
  UPDATE tournament_matches SET window_opens_at=(item->>'opensAt')::timestamptz,window_closes_at=(item->>'closesAt')::timestamptz,
   ready_at=(item->>'opensAt')::timestamptz,ready_player1=false,ready_player2=false WHERE id=(item->>'id')::uuid;
 END LOOP;
 UPDATE tournament_operations_outbox SET cancelled_at=now() WHERE tournament_id=p_event AND cancelled_at IS NULL;
END $$;
