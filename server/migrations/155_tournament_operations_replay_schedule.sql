CREATE FUNCTION tournament_operations_validate_window(p_event uuid,p_start timestamptz,p_end timestamptz) RETURNS void LANGUAGE plpgsql STABLE AS $$
DECLARE o tournament_operations%ROWTYPE;
BEGIN
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=p_event AND enabled;
 IF p_start IS NULL OR p_end IS NULL OR p_start<now() OR p_end-p_start<make_interval(mins=>(o.policy->>'windowMinutes')::integer) THEN RAISE EXCEPTION 'Choose a future window long enough for the published games'; END IF;
 IF o.policy->>'mode'='multi_day' AND((p_start AT TIME ZONE(o.policy->>'timezone'))::date<>(p_end AT TIME ZONE(o.policy->>'timezone'))::date
  OR (p_start AT TIME ZONE(o.policy->>'timezone'))::time<(o.policy->>'dayStart')::time
  OR (p_end AT TIME ZONE(o.policy->>'timezone'))::time>(o.policy->>'dayEnd')::time) THEN RAISE EXCEPTION 'Keep the full window inside the published local playing hours'; END IF;
END $$;

CREATE FUNCTION tournament_operations_replay_calendar(p_event uuid,p_match uuid,p_affected uuid[],p_start timestamptz,p_end timestamptz) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE o tournament_operations%ROWTYPE; m tournament_matches%ROWTYPE; root_window tournament_round_windows%ROWTYPE;
 wave_row record; w tournament_round_windows%ROWTYPE; g tournament_matches%ROWTYPE; starts timestamptz; ends timestamptz; previous_end timestamptz=p_end;
 match_start timestamptz; match_end timestamptz; match_duration integer;
 day date; previous_day date; today_count integer; duration integer; windows jsonb='[]'; games jsonb='[]';
BEGIN
 PERFORM tournament_operations_validate_window(p_event,p_start,p_end);
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=p_event;
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=p_match AND tournament_id=p_event;
 IF EXISTS(SELECT 1 FROM tournament_matches prior WHERE prior.id IN(SELECT id FROM tournament_operations_upstream(m.id))
  AND coalesce(prior.completed_at,prior.window_closes_at,(tournament_match_admission(prior.id)->>'closesAt')::timestamptz)+make_interval(mins=>(o.policy->>'restMinutes')::integer)>p_start) THEN RAISE EXCEPTION 'Allow minimum rest after the preceding matches'; END IF;
 games=jsonb_build_array(jsonb_build_object('id',p_match,'opensAt',p_start,'closesAt',p_end));
 IF o.policy->>'mode'='live' THEN
  SELECT games||coalesce(jsonb_agg(jsonb_build_object('id',id,'opensAt',NULL,'closesAt',NULL,'afterPreviousMatch',true) ORDER BY id),'[]') INTO games FROM tournament_matches WHERE id=ANY(p_affected) AND id<>p_match;
  RETURN jsonb_build_object('windows',windows,'matches',games);
 END IF;
 SELECT * INTO STRICT root_window FROM tournament_round_windows WHERE tournament_id=p_event AND bracket_type=m.bracket_type AND round_number=m.round_number AND final_number=CASE WHEN m.bracket_type='grand_final' THEN m.match_number ELSE 0 END;
 previous_day=(p_start AT TIME ZONE(o.policy->>'timezone'))::date;
 SELECT count(DISTINCT wave) INTO today_count FROM tournament_round_windows WHERE tournament_id=p_event AND wave<=root_window.wave AND(opens_at AT TIME ZONE(o.policy->>'timezone'))::date=previous_day;
 today_count=greatest(1,today_count);
 FOR wave_row IN SELECT wave,min(opens_at) opens_at,max(closes_at-opens_at) duration FROM tournament_round_windows WHERE tournament_id=p_event AND wave>root_window.wave GROUP BY wave ORDER BY wave LOOP
  duration=ceil(extract(epoch FROM wave_row.duration)/60)::integer;
  starts=tournament_operations_next_window(greatest(wave_row.opens_at,previous_end+make_interval(mins=>(o.policy->>'restMinutes')::integer)),duration,o.policy);
  day=(starts AT TIME ZONE(o.policy->>'timezone'))::date;
  IF day=previous_day AND today_count>=(o.policy->>'roundsPerDay')::integer THEN
   starts=tournament_operations_next_window(((day+1)+(o.policy->>'dayStart')::time) AT TIME ZONE(o.policy->>'timezone'),duration,o.policy);
   day=(starts AT TIME ZONE(o.policy->>'timezone'))::date;
  END IF;
  IF day IS DISTINCT FROM previous_day THEN today_count=0; END IF;
  today_count=today_count+1;previous_day=day;ends=starts+make_interval(mins=>duration);previous_end=ends;
  FOR w IN SELECT * FROM tournament_round_windows WHERE tournament_id=p_event AND wave=wave_row.wave ORDER BY id LOOP
   IF EXISTS(SELECT 1 FROM tournament_matches live WHERE live.tournament_id=p_event AND live.bracket_type=w.bracket_type AND live.round_number=w.round_number AND(w.final_number=0 OR live.match_number=w.final_number) AND live.status='in_progress' AND NOT(live.id=ANY(p_affected))) THEN RAISE EXCEPTION 'Another game is running in the affected calendar; finish or hold its attempt before changing the schedule'; END IF;
   windows=windows||jsonb_build_array(jsonb_build_object('id',w.id,'bracketType',w.bracket_type,'roundNumber',w.round_number,'finalNumber',w.final_number,'wave',w.wave,'opensAt',starts,'closesAt',ends,'previousOpensAt',w.opens_at,'previousClosesAt',w.closes_at));
   FOR g IN SELECT * FROM tournament_matches game WHERE game.tournament_id=p_event AND game.bracket_type=w.bracket_type AND game.round_number=w.round_number AND(w.final_number=0 OR game.match_number=w.final_number) AND(game.id=ANY(p_affected) OR game.status NOT IN('completed','forfeit','bye')) ORDER BY game.id LOOP
    -- Keep the full individual duration when a preceding replay moves its start.
    match_duration=greatest(duration,ceil(extract(epoch FROM(g.window_closes_at-g.window_opens_at))/60)::integer);
    match_start=tournament_operations_next_window(greatest(starts,g.window_opens_at),match_duration,o.policy);
    match_end=match_start+make_interval(mins=>match_duration);
    games=games||jsonb_build_array(jsonb_build_object('id',g.id,'opensAt',match_start,'closesAt',match_end));
    previous_end=greatest(previous_end,match_end);
   END LOOP;
  END LOOP;
  -- An individual match on a later day already consumes one wave on that day.
  day=(previous_end AT TIME ZONE(o.policy->>'timezone'))::date;
  IF day>previous_day THEN previous_day=day;today_count=1; END IF;
 END LOOP;
 RETURN jsonb_build_object('windows',windows,'matches',games);
END $$;
