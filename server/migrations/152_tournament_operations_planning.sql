-- Freeze the timings used by the calendar so later global settings do not
-- lengthen games in the middle of a published event.
CREATE FUNCTION tournament_operations_pacing() RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE c jsonb; preset text;
BEGIN
 SELECT config_value INTO c FROM game_config WHERE config_key='flow_pacing_profiles';
 preset=coalesce(c->>'tournamentPreset','classic');
 RETURN jsonb_build_object('preset',preset,'questionReadMs',2000,
  'countdownSeconds',CASE preset WHEN 'balanced' THEN 2 WHEN 'fast' THEN 1 WHEN 'turbo' THEN 0 ELSE 3 END,
  'revealDelayMs',CASE WHEN c->>'revealDelayMs' ~ '^[0-9]{1,5}$' THEN least(10000,(c->>'revealDelayMs')::integer) ELSE CASE preset WHEN 'balanced' THEN 700 WHEN 'fast' THEN 320 WHEN 'turbo' THEN 120 ELSE 5000 END END,
  'roundIntroMs',CASE WHEN c->>'roundIntroMs' ~ '^[0-9]{1,5}$' THEN least(10000,(c->>'roundIntroMs')::integer) ELSE 1200 END);
END $$;
ALTER TABLE tournament_operations ADD COLUMN pacing jsonb NOT NULL DEFAULT tournament_operations_pacing();

CREATE FUNCTION tournament_operations_next_window(p_earliest timestamptz,p_minutes integer,p_policy jsonb) RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE day date; local_start timestamp; start_at timestamptz; end_at timestamptz; tries integer=0;
BEGIN
 IF p_policy->>'mode'='live' THEN RETURN p_earliest; END IF;
 day=(p_earliest AT TIME ZONE (p_policy->>'timezone'))::date;
 LOOP
  local_start=greatest(day+(p_policy->>'dayStart')::time,p_earliest AT TIME ZONE (p_policy->>'timezone'));
  start_at=local_start AT TIME ZONE (p_policy->>'timezone');
  IF start_at AT TIME ZONE (p_policy->>'timezone') IS DISTINCT FROM local_start THEN RAISE EXCEPTION 'Playing window falls in a daylight-saving clock change; choose different daily hours'; END IF;
  end_at=start_at+make_interval(mins=>p_minutes);
  IF start_at>=p_earliest AND (end_at AT TIME ZONE (p_policy->>'timezone'))::date=day
   AND (end_at AT TIME ZONE (p_policy->>'timezone'))::time<=(p_policy->>'dayEnd')::time THEN RETURN start_at; END IF;
  day=day+1; p_earliest=(day+(p_policy->>'dayStart')::time) AT TIME ZONE (p_policy->>'timezone');
  tries=tries+1; IF tries>370 THEN RAISE EXCEPTION 'Playing hours cannot accommodate this window'; END IF;
 END LOOP;
END $$;
