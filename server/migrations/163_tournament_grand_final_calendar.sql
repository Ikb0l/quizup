-- Match grand-final windows to the engine and schedule them after both brackets.
CREATE OR REPLACE FUNCTION tournament_operations_calendar_plan_with_pacing(e tournaments,p_policy jsonb,p_pacing jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE p jsonb; rounds integer; waves integer; slots integer; span integer; minutes_day integer; min_minutes integer; result jsonb;
 pacing jsonb; games integer; wave integer; starts timestamptz; next_start timestamptz; previous_day date; wave_day date; today_count integer=0; times jsonb='{}';
BEGIN
 p=tournament_operations_policy(p_policy);
 IF e.bracket_size NOT IN(8,16,32,64,128) OR e.bracket_size IS NULL OR e.format NOT IN('single_elimination','double_elimination') OR e.format IS NULL
  OR e.question_count IS NULL OR e.question_count NOT BETWEEN 1 AND 1000 OR e.time_per_question_ms IS NULL OR e.time_per_question_ms NOT BETWEEN 5000 AND 200000 OR e.tournament_start IS NULL THEN RAISE EXCEPTION 'Valid tournament settings are required for calendar preview'; END IF;
 rounds=round(ln(e.bracket_size)/ln(2))::integer;
 waves=CASE WHEN e.format='double_elimination' THEN 2*rounds ELSE rounds END;
 span=(p->>'windowMinutes')::integer+(p->>'restMinutes')::integer;
 minutes_day=extract(epoch FROM ((p->>'dayEnd')::time-(p->>'dayStart')::time))/60;
 slots=least((p->>'roundsPerDay')::integer,(minutes_day+(p->>'restMinutes')::integer)/span);
 IF slots<1 THEN RAISE EXCEPTION 'Playing hours cannot fit one round window'; END IF;
 pacing=coalesce(p_pacing,tournament_operations_pacing());
 SELECT greatest(coalesce(max(value::text::integer),1),1) INTO games
  FROM jsonb_path_query(coalesce(e.best_of_by_round,'{}'),'strict $.** ? (@.type() == "number")') value;
 games=games+(p->>'replayBudget')::integer;
 min_minutes=ceil(games*((e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END)*
  (e.time_per_question_ms+2000+(pacing->>'revealDelayMs')::integer+(pacing->>'roundIntroMs')::integer+10000)::numeric
  +(pacing->>'countdownSeconds')::integer*1000+(p->>'disconnectSeconds')::integer*1000+(p->>'noShowMinutes')::integer*60000)/60000)::integer+(p->>'appealMinutes')::integer;
 IF (p->>'windowMinutes')::integer<min_minutes THEN RAISE EXCEPTION 'Round window too short; allow at least % minutes for games, attendance and reserved replays',min_minutes; END IF;
 waves=CASE WHEN e.format='double_elimination' THEN 2*rounds+CASE WHEN e.grand_final_reset THEN 1 ELSE 0 END ELSE rounds END;
 next_start=e.tournament_start;
 FOR wave IN 1..waves LOOP
  starts=tournament_operations_next_window(next_start,(p->>'windowMinutes')::integer,p);
  wave_day=(starts AT TIME ZONE (p->>'timezone'))::date;
  IF p->>'mode'='multi_day' AND wave_day=previous_day AND today_count>=slots THEN
   starts=tournament_operations_next_window(((wave_day+1)+(p->>'dayStart')::time) AT TIME ZONE (p->>'timezone'),(p->>'windowMinutes')::integer,p);
   wave_day=(starts AT TIME ZONE (p->>'timezone'))::date;
  END IF;
  IF wave_day IS DISTINCT FROM previous_day THEN today_count=0; END IF;
  today_count=today_count+1; previous_day=wave_day;
  times=times||jsonb_build_object(wave::text,starts);
  next_start=starts+make_interval(mins=>span);
 END LOOP;
 WITH stages AS (
  SELECT 'winners'::text bracket,r round_number,0 final_number,CASE WHEN e.format='double_elimination' AND r>1 THEN 2*r-2 ELSE r END wave FROM generate_series(1,rounds) r
  UNION ALL SELECT 'losers',r,0,r+1 FROM generate_series(1,CASE WHEN e.format='double_elimination' THEN 2*(rounds-1) ELSE 0 END) r
  UNION ALL SELECT 'grand_final',3*rounds-2+r,r,2*rounds-1+r FROM generate_series(1,CASE WHEN e.format='double_elimination' THEN CASE WHEN e.grand_final_reset THEN 2 ELSE 1 END ELSE 0 END) r
 ), windows AS (
  SELECT *, (times->>stages.wave::text)::timestamptz starts FROM stages
 ) SELECT jsonb_agg(jsonb_build_object('bracketType',bracket,'roundNumber',round_number,'finalNumber',final_number,'wave',windows.wave,
  'opensAt',windows.starts,'closesAt',windows.starts+make_interval(mins=>(p->>'windowMinutes')::integer),'checkinAt',windows.starts-make_interval(mins=>(p->>'checkinMinutes')::integer)) ORDER BY windows.wave,bracket,final_number) INTO result FROM windows;
 RETURN jsonb_build_object('pacing',pacing,'policy',p,'windows',result,'minimumWindowMinutes',min_minutes,'waves',waves,
  'maximumGamesPerPlayer',CASE WHEN e.format='double_elimination' THEN 2*rounds ELSE rounds END*(5+(p->>'replayBudget')::integer),
  'questionBudgetPerPlayer',CASE WHEN e.format='double_elimination' THEN 2*rounds ELSE rounds END*(5+(p->>'replayBudget')::integer)*(e.question_count+15));
END $$;

-- Preserve window IDs and completed/started match timing. Use the same round
-- numbers as generateBracket and the reset created by match progression.
UPDATE tournament_round_windows w SET
 round_number=3*round(ln(t.bracket_size)/ln(2))::integer-2+w.final_number,
 wave=2*round(ln(t.bracket_size)/ln(2))::integer-1+w.final_number,revision=w.revision+1
FROM tournaments t WHERE t.id=w.tournament_id AND w.bracket_type='grand_final';

-- Unplayed grand finals must follow the last losers round. Retain any later
-- administrator schedule and keep each full window within the published hours
-- and daily limit. A match that has begun retains its existing timing.
DO $$
DECLARE w tournament_round_windows%ROWTYPE; o tournament_operations%ROWTYPE; earliest timestamptz;
 starts timestamptz; ends timestamptz; day date; duration integer; daily integer;
BEGIN
 FOR w IN SELECT rw.* FROM tournament_round_windows rw JOIN tournaments t ON t.id=rw.tournament_id
  JOIN tournament_operations ops ON ops.tournament_id=t.id
  WHERE rw.bracket_type='grand_final' AND ops.enabled AND ops.policy->>'mode'='multi_day'
   AND t.status IN('registration','upcoming','in_progress','paused')
   AND NOT EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id AND m.bracket_type='grand_final'
    AND m.match_number=rw.final_number AND(m.status IN('in_progress','completed','forfeit','bye') OR m.series_game_count>0))
  ORDER BY rw.tournament_id,rw.final_number FOR UPDATE OF rw LOOP
  SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=w.tournament_id;
  SELECT max(greatest(prior.closes_at,actual.closes_at))+make_interval(mins=>(o.policy->>'restMinutes')::integer) INTO earliest
   FROM tournament_round_windows prior
   LEFT JOIN LATERAL(SELECT max(m.window_closes_at) closes_at FROM tournament_matches m
    WHERE m.tournament_id=prior.tournament_id AND m.bracket_type=prior.bracket_type AND m.round_number=prior.round_number
     AND(prior.final_number=0 OR m.match_number=prior.final_number)) actual ON true
   WHERE prior.tournament_id=w.tournament_id AND prior.wave<w.wave;
  duration=ceil(extract(epoch FROM(w.closes_at-w.opens_at))/60)::integer;
  starts=tournament_operations_next_window(greatest(w.opens_at,earliest),duration,o.policy);
  LOOP
   day=(starts AT TIME ZONE(o.policy->>'timezone'))::date;
   SELECT count(DISTINCT wave) INTO daily FROM tournament_round_windows
    WHERE tournament_id=w.tournament_id AND wave<w.wave AND(opens_at AT TIME ZONE(o.policy->>'timezone'))::date=day;
   EXIT WHEN daily<(o.policy->>'roundsPerDay')::integer;
   starts=tournament_operations_next_window(((day+1)+(o.policy->>'dayStart')::time) AT TIME ZONE(o.policy->>'timezone'),duration,o.policy);
  END LOOP;
  ends=starts+make_interval(mins=>duration);
  UPDATE tournament_round_windows SET opens_at=starts,closes_at=ends,checkin_at=starts-make_interval(mins=>(o.policy->>'checkinMinutes')::integer),revision=revision+1 WHERE id=w.id;
  -- The old mapping left these matches without inherited scheduling. Keep
  -- explicit individual overrides; inherited schedules follow the repaired row.
  UPDATE tournament_matches SET scheduled_time=starts,ready_at=greatest(ready_at,starts),ready_player1=false,ready_player2=false
   WHERE tournament_id=w.tournament_id AND bracket_type='grand_final' AND match_number=w.final_number
    AND status IN('pending','ready') AND window_opens_at IS NULL;
 END LOOP;
END $$;
UPDATE tournament_operations o SET revision=revision+1,updated_at=now()
 WHERE EXISTS(SELECT 1 FROM tournament_round_windows w WHERE w.tournament_id=o.tournament_id AND w.bracket_type='grand_final');
