-- Keep saved drafts editable when global pacing changes, and freeze final
-- pacing at publication so a later global edit cannot invalidate its calendar.
ALTER TABLE season_championships ADD COLUMN operations_pacing jsonb;
UPDATE season_championships c SET operations_pacing=o.pacing FROM tournament_operations o WHERE o.tournament_id=c.tournament_id AND c.config#>'{online,operationsPolicy}' IS NOT NULL;
UPDATE season_championships SET operations_pacing=tournament_operations_pacing() WHERE state<>'draft' AND operations_pacing IS NULL AND config#>'{online,operationsPolicy}' IS NOT NULL;


CREATE FUNCTION tournament_operations_calendar_plan_with_pacing(e tournaments,p_policy jsonb,p_pacing jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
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
 waves=CASE WHEN e.format='double_elimination' THEN 2*rounds-1+CASE WHEN e.grand_final_reset THEN 1 ELSE 0 END ELSE rounds END;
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
  UNION ALL SELECT 'grand_final',1,r,2*rounds-2+r FROM generate_series(1,CASE WHEN e.format='double_elimination' THEN CASE WHEN e.grand_final_reset THEN 2 ELSE 1 END ELSE 0 END) r
 ), windows AS (
  SELECT *, (times->>stages.wave::text)::timestamptz starts FROM stages
 ) SELECT jsonb_agg(jsonb_build_object('bracketType',bracket,'roundNumber',round_number,'finalNumber',final_number,'wave',windows.wave,
  'opensAt',windows.starts,'closesAt',windows.starts+make_interval(mins=>(p->>'windowMinutes')::integer),'checkinAt',windows.starts-make_interval(mins=>(p->>'checkinMinutes')::integer)) ORDER BY windows.wave,bracket,final_number) INTO result FROM windows;
 RETURN jsonb_build_object('pacing',pacing,'policy',p,'windows',result,'minimumWindowMinutes',min_minutes,'waves',waves,
  'maximumGamesPerPlayer',CASE WHEN e.format='double_elimination' THEN 2*rounds ELSE rounds END*(5+(p->>'replayBudget')::integer),
  'questionBudgetPerPlayer',CASE WHEN e.format='double_elimination' THEN 2*rounds ELSE rounds END*(5+(p->>'replayBudget')::integer)*(e.question_count+15));
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_calendar_plan(e tournaments,p_policy jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE pacing jsonb;
BEGIN
 SELECT coalesce(o.pacing,c.operations_pacing) INTO pacing FROM (SELECT 1) dummy
 LEFT JOIN tournament_operations o ON o.tournament_id=e.id
 LEFT JOIN season_championships c ON c.season_id=CASE WHEN e.qualification_rules->>'source'='season_final' THEN (e.qualification_rules->>'seasonId')::uuid END;
 RETURN tournament_operations_calendar_plan_with_pacing(e,p_policy,pacing);
END $$;

CREATE FUNCTION season_championship_calendar_with_pacing(p jsonb,p_pacing jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE e tournaments%ROWTYPE; policy jsonb; plan jsonb; size integer=8; o jsonb=p->'online';
BEGIN
 IF p->>'delivery' IS DISTINCT FROM 'online' OR NOT(o ? 'operationsPolicy') THEN RETURN NULL; END IF;
 policy=tournament_operations_policy(o->'operationsPolicy');
 IF policy->>'timezone' IS DISTINCT FROM p->>'timezone' THEN RAISE EXCEPTION 'CHAMPIONSHIP_SCHEDULE_TIMEZONE_MISMATCH'; END IF;
 IF policy->>'publication' IS DISTINCT FROM (CASE WHEN o->>'resultsMode'='review' THEN 'manual' ELSE 'automatic' END) THEN RAISE EXCEPTION 'CHAMPIONSHIP_PUBLICATION_POLICY_MISMATCH'; END IF;
 WHILE size<(p->>'capacity')::integer LOOP size=size*2; END LOOP;
 e.bracket_size=size; e.format=o->>'format'; e.question_count=(o->>'questionCount')::integer; e.time_per_question_ms=(o->>'timePerQuestionMs')::integer;
 e.tournament_start=to_timestamp((p->>'eventStartsAtMs')::numeric/1000); e.overtime_enabled=true; e.grand_final_reset=(o->>'grandFinalReset')::boolean;
 e.best_of_by_round=jsonb_build_object('early',(o->>'earlyBestOf')::integer,'semifinal',(o->>'semifinalBestOf')::integer,'final',(o->>'finalBestOf')::integer);
 plan=tournament_operations_calendar_plan_with_pacing(e,policy,p_pacing);
 IF policy->>'mode'='multi_day' AND (plan#>>'{windows,0,opensAt}')::timestamptz IS DISTINCT FROM e.tournament_start THEN
  RAISE EXCEPTION 'Schedule the championship start inside its daily playing hours with enough time for the first round';
 END IF;
 IF p->>'eventEndsAtMs' IS NOT NULL AND to_timestamp((p->>'eventEndsAtMs')::numeric/1000)<(SELECT max((w->>'closesAt')::timestamptz) FROM jsonb_array_elements(plan->'windows') w) THEN
  RAISE EXCEPTION 'Championship end must cover every scheduled round; extend it or leave it open';
 END IF;
 RETURN plan;
END $$;

CREATE OR REPLACE FUNCTION season_championship_calendar(p jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
BEGIN RETURN season_championship_calendar_with_pacing(p,NULL); END $$;

CREATE FUNCTION season_championship_freeze_pacing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.state<>'draft' AND NEW.operations_pacing IS DISTINCT FROM OLD.operations_pacing THEN RAISE EXCEPTION 'CHAMPIONSHIP_PACING_FROZEN'; END IF;
 IF NEW.state='published' AND (TG_OP='INSERT' OR OLD.state='draft') AND NEW.config#>'{online,operationsPolicy}' IS NOT NULL THEN
  NEW.operations_pacing=tournament_operations_pacing();
  PERFORM season_championship_calendar_with_pacing(NEW.config,NEW.operations_pacing);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_championship_freeze_pacing BEFORE INSERT OR UPDATE ON season_championships FOR EACH ROW EXECUTE FUNCTION season_championship_freeze_pacing();

CREATE FUNCTION season_final_operations_pacing() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pacing jsonb;
BEGIN
 SELECT c.operations_pacing INTO pacing FROM tournaments t JOIN season_championships c ON c.season_id=(t.qualification_rules->>'seasonId')::uuid
 WHERE t.id=NEW.tournament_id AND t.qualification_rules->>'source'='season_final';
 IF pacing IS NOT NULL THEN NEW.pacing=pacing; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_final_operations_pacing BEFORE INSERT OR UPDATE OF pacing ON tournament_operations FOR EACH ROW EXECUTE FUNCTION season_final_operations_pacing();


CREATE OR REPLACE FUNCTION season_championship_overview(p_season uuid,p_user uuid,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb; c season_championships%ROWTYPE; t tournaments%ROWTYPE; stage text; reason text; entrants integer; calendar jsonb; calendar_error text;
BEGIN
 result=season_championship_base_overview(p_season,p_user,p_admin);
 SELECT * INTO c FROM season_championships WHERE season_id=p_season AND(p_admin OR state<>'draft');
 IF c.config->>'delivery' IS DISTINCT FROM 'online' THEN RETURN result; END IF;
 IF NOT p_admin THEN result=result#-'{config,online,questionPoolIds}'#-'{config,online,topicKey}'; END IF;
 IF p_admin AND c.tournament_id IS NULL THEN
  BEGIN calendar=season_championship_calendar_with_pacing(c.config,c.operations_pacing);
  EXCEPTION WHEN OTHERS THEN calendar_error=SQLERRM;
  END;
 END IF;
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
  'calendar',calendar,'calendarError',calendar_error,'entrants',entrants,'minimumEntrants',(c.config#>>'{online,minParticipants}')::integer,'reason',reason));
END $$;
