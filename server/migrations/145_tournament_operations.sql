-- Opt-in operations. Historical events are not silently rescheduled.
CREATE TABLE tournament_operations (
 tournament_id uuid PRIMARY KEY REFERENCES tournaments(id), revision bigint NOT NULL DEFAULT 1, enabled boolean NOT NULL DEFAULT true,
 policy jsonb NOT NULL, held_reason text, outage_at timestamptz,
 publication_state text NOT NULL DEFAULT 'playing' CHECK(publication_state IN('playing','provisional','published','correcting')),
 publication_due_at timestamptz, publication_version integer NOT NULL DEFAULT 0, provisional_winner uuid REFERENCES tournament_participants(id), publication_authorized boolean NOT NULL DEFAULT false,
 archived_at timestamptz, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tournament_round_windows (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id),
 bracket_type text NOT NULL CHECK(bracket_type IN('winners','losers','grand_final')), round_number integer NOT NULL CHECK(round_number>0),
 final_number integer NOT NULL DEFAULT 0 CHECK(final_number BETWEEN 0 AND 2), wave integer NOT NULL CHECK(wave>0),
 opens_at timestamptz NOT NULL, closes_at timestamptz NOT NULL, checkin_at timestamptz NOT NULL,
 held_reason text, revision bigint NOT NULL DEFAULT 1,
 UNIQUE(tournament_id,bracket_type,round_number,final_number), CHECK(closes_at>opens_at), CHECK(checkin_at<=opens_at)
);
ALTER TABLE tournament_matches ADD COLUMN operations_revision bigint NOT NULL DEFAULT 0,
 ADD COLUMN operations_hold text, ADD COLUMN window_opens_at timestamptz, ADD COLUMN window_closes_at timestamptz,
 ADD COLUMN attempt_generation integer NOT NULL DEFAULT 0,
 ADD COLUMN appeal_until timestamptz,
 ADD CONSTRAINT tournament_match_window CHECK(window_closes_at IS NULL OR window_opens_at IS NULL OR window_closes_at>window_opens_at);
-- The game ordinal counts accepted attempts, including subsequently superseded
-- games and draws. It is deliberately independent of the best-of win target.
ALTER TABLE tournament_matches DROP CONSTRAINT tournament_matches_series_values_check;
ALTER TABLE tournament_matches ADD CONSTRAINT tournament_matches_series_values_check CHECK(
 series_wins_player1>=0 AND series_wins_player2>=0 AND series_game_count>=0
 AND series_wins_player1<=best_of AND series_wins_player2<=best_of) NOT VALID;
CREATE TABLE tournament_match_dependencies (
 tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id),
 source_id uuid NOT NULL REFERENCES tournament_matches(id), target_id uuid NOT NULL REFERENCES tournament_matches(id),
 target_slot integer NOT NULL CHECK(target_slot IN(1,2)), PRIMARY KEY(source_id,target_id,target_slot), CHECK(source_id<>target_id)
);
CREATE INDEX tournament_dependency_target ON tournament_match_dependencies(target_id);
CREATE TABLE tournament_operation_receipts (
 operation_id uuid PRIMARY KEY, tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id),
 actor_id uuid NOT NULL, action text NOT NULL, request_hash text NOT NULL, reason text NOT NULL,
 before_data jsonb NOT NULL, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tournament_game_attempts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id),
 match_id uuid NOT NULL REFERENCES tournament_matches(id), ordinal integer NOT NULL, generation integer NOT NULL,
 runtime_id text, before_match jsonb NOT NULL, after_match jsonb NOT NULL, participants_before jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(), UNIQUE(match_id,ordinal)
);
CREATE TABLE tournament_attempt_supersessions (
 attempt_id uuid PRIMARY KEY REFERENCES tournament_game_attempts(id), operation_id uuid NOT NULL,
 actor_id uuid NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tournament_participant_baselines (
 participant_id uuid PRIMARY KEY REFERENCES tournament_participants(id), tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id),
 data jsonb NOT NULL
);
CREATE TABLE tournament_staff (
 tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id), admin_id uuid NOT NULL REFERENCES admin_users(id),
 role text NOT NULL CHECK(role IN('referee','scheduler','results_manager')), assigned_by uuid NOT NULL,
 PRIMARY KEY(tournament_id,admin_id,role)
);
CREATE TABLE tournament_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id),
 match_id uuid NOT NULL REFERENCES tournament_matches(id), opened_by uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('dispute','reschedule','technical','attendance')),
 status text NOT NULL DEFAULT 'open' CHECK(status IN('open','resolved','dismissed')),
 description text NOT NULL CHECK(length(description) BETWEEN 5 AND 2000), evidence jsonb NOT NULL DEFAULT '[]',
 assigned_admin_id uuid REFERENCES admin_users(id), resolution text, resolved_by uuid, resolved_at timestamptz,
 revision bigint NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tournament_cases_attention ON tournament_cases(tournament_id,created_at) WHERE status='open';
CREATE UNIQUE INDEX tournament_case_open_user_kind ON tournament_cases(match_id,opened_by,kind) WHERE status='open';
CREATE TABLE tournament_case_notes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), case_id uuid NOT NULL REFERENCES tournament_cases(id),
 author_id uuid NOT NULL, body text NOT NULL, evidence jsonb NOT NULL DEFAULT '[]', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tournament_day_checkins (
 tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id), user_id uuid NOT NULL,
 local_date date NOT NULL, checked_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tournament_id,user_id,local_date)
);
CREATE TABLE tournament_availability (
 tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id), user_id uuid NOT NULL,
 windows jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tournament_id,user_id)
);
CREATE TABLE tournament_operations_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id),
 user_id uuid NOT NULL, dedupe_key text NOT NULL, kind text NOT NULL, body jsonb NOT NULL,
 due_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz, attempts integer NOT NULL DEFAULT 0,
 last_error text, cancelled_at timestamptz,
 realtime_status text NOT NULL DEFAULT 'pending' CHECK(realtime_status IN('pending','sent','skipped','uncertain')),
 telegram_status text NOT NULL DEFAULT 'pending' CHECK(telegram_status IN('pending','sent','skipped','uncertain')),
 telegram_attempts integer NOT NULL DEFAULT 0, telegram_next_attempt_at timestamptz NOT NULL DEFAULT now(),
 telegram_claim uuid, telegram_error text, UNIQUE(tournament_id,user_id,dedupe_key)
);
CREATE INDEX tournament_operations_outbox_due ON tournament_operations_outbox(due_at) WHERE delivered_at IS NULL AND cancelled_at IS NULL;
CREATE TABLE tournament_publications (
 tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id), version integer NOT NULL,
 standings jsonb NOT NULL, created_by uuid, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tournament_id,version)
);
CREATE TABLE tournament_reward_adjustments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tournament_id uuid NOT NULL REFERENCES tournament_operations(tournament_id),
 publication_version integer NOT NULL, user_id uuid NOT NULL, previous_reward jsonb NOT NULL, corrected_reward jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','applied','waived')),
 resolution text, resolved_by uuid, resolved_at timestamptz, UNIQUE(tournament_id,publication_version,user_id)
);
CREATE TABLE tournament_operation_templates (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK(length(name) BETWEEN 1 AND 100),
 policy jsonb NOT NULL, event_settings jsonb NOT NULL, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tournament_operations_heartbeat (id boolean PRIMARY KEY DEFAULT true CHECK(id), last_seen_at timestamptz NOT NULL);
INSERT INTO tournament_operations_heartbeat VALUES(true,now());

CREATE FUNCTION tournament_operations_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Tournament history is append-only'; END $$;
CREATE TRIGGER tournament_receipt_immutable BEFORE UPDATE OR DELETE ON tournament_operation_receipts FOR EACH ROW EXECUTE FUNCTION tournament_operations_append_only();
CREATE TRIGGER tournament_attempt_immutable BEFORE UPDATE OR DELETE ON tournament_game_attempts FOR EACH ROW EXECUTE FUNCTION tournament_operations_append_only();
CREATE TRIGGER tournament_supersession_immutable BEFORE UPDATE OR DELETE ON tournament_attempt_supersessions FOR EACH ROW EXECUTE FUNCTION tournament_operations_append_only();
CREATE TRIGGER tournament_baseline_immutable BEFORE UPDATE OR DELETE ON tournament_participant_baselines FOR EACH ROW EXECUTE FUNCTION tournament_operations_append_only();
CREATE TRIGGER tournament_publication_immutable BEFORE UPDATE OR DELETE ON tournament_publications FOR EACH ROW EXECUTE FUNCTION tournament_operations_append_only();
CREATE TRIGGER tournament_case_note_immutable BEFORE UPDATE OR DELETE ON tournament_case_notes FOR EACH ROW EXECUTE FUNCTION tournament_operations_append_only();

CREATE FUNCTION tournament_operations_policy(p jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r jsonb;
BEGIN
 IF jsonb_typeof(p)<>'object' OR p IS NULL THEN RAISE EXCEPTION 'Operations policy required'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p) k WHERE k NOT IN('mode','timezone','dayStart','dayEnd','roundsPerDay','windowMinutes','restMinutes','checkinMinutes','noShowMinutes','disconnectSeconds','appealMinutes','publication','replayBudget','outageSeconds')) THEN RAISE EXCEPTION 'Unknown operations policy field'; END IF;
 r=jsonb_build_object('mode','live','timezone','UTC','dayStart','09:00','dayEnd','21:00','roundsPerDay',3,'windowMinutes',120,
  'restMinutes',2,'checkinMinutes',0,'noShowMinutes',2,'disconnectSeconds',60,'appealMinutes',0,'publication','manual','replayBudget',2,'outageSeconds',180)
  ||CASE WHEN p->>'mode'='multi_day' THEN '{"roundsPerDay":2,"windowMinutes":240,"restMinutes":10,"checkinMinutes":30,"noShowMinutes":15,"disconnectSeconds":90,"appealMinutes":15}'::jsonb ELSE '{}'::jsonb END||p;
 IF EXISTS(SELECT 1 FROM jsonb_each(r) WHERE value='null'::jsonb) THEN RAISE EXCEPTION 'Operations policy fields cannot be null'; END IF;
 IF r->>'mode' NOT IN('live','multi_day') OR r->>'publication' NOT IN('automatic','manual')
 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=r->>'timezone')
 OR r->>'dayStart' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR r->>'dayEnd' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 OR (r->>'dayStart')::time>=(r->>'dayEnd')::time
 OR (r->>'roundsPerDay')::integer NOT BETWEEN 1 AND 24 OR (r->>'windowMinutes')::integer NOT BETWEEN 5 AND 720
 OR (r->>'restMinutes')::integer NOT BETWEEN 0 AND 240 OR (r->>'checkinMinutes')::integer NOT BETWEEN 0 AND 1440
 OR (r->>'noShowMinutes')::integer NOT BETWEEN 1 AND 240 OR (r->>'disconnectSeconds')::integer NOT BETWEEN 30 AND 600
 OR (r->>'appealMinutes')::integer NOT BETWEEN 0 AND 10080 OR (r->>'replayBudget')::integer NOT BETWEEN 0 AND 10
 OR (r->>'outageSeconds')::integer NOT BETWEEN 120 AND 3600 THEN RAISE EXCEPTION 'Invalid tournament operations policy'; END IF;
 RETURN r;
END $$;

-- Grand-final reset has its own reserved window. Winners and losers waves
-- share a window only when neither depends on the other.
CREATE FUNCTION tournament_operations_calendar_plan(e tournaments,p_policy jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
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
 SELECT coalesce(o.pacing,tournament_operations_pacing()) INTO pacing FROM (SELECT 1) dummy LEFT JOIN tournament_operations o ON o.tournament_id=e.id;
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
 RETURN jsonb_build_object('policy',p,'windows',result,'minimumWindowMinutes',min_minutes,'waves',waves,
  'maximumGamesPerPlayer',CASE WHEN e.format='double_elimination' THEN 2*rounds ELSE rounds END*(5+(p->>'replayBudget')::integer),
  'questionBudgetPerPlayer',CASE WHEN e.format='double_elimination' THEN 2*rounds ELSE rounds END*(5+(p->>'replayBudget')::integer)*(e.question_count+15));
END $$;

CREATE FUNCTION tournament_operations_calendar(p_event uuid,p_policy jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE e tournaments%ROWTYPE;
BEGIN
 SELECT * INTO STRICT e FROM tournaments WHERE id=p_event;
 RETURN tournament_operations_calendar_plan(e,p_policy);
END $$;
CREATE FUNCTION tournament_operations_calendar_draft(p_settings jsonb,p_policy jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE e tournaments%ROWTYPE;
BEGIN
 SELECT * INTO e FROM jsonb_populate_record(NULL::tournaments,jsonb_build_object(
  'bracket_size',p_settings->'bracketSize','format',p_settings->'format','question_count',p_settings->'questionCount',
  'time_per_question_ms',p_settings->'timePerQuestionMs','tournament_start',p_settings->'tournamentStart',
  'best_of_by_round',p_settings->'bestOfByRound','overtime_enabled',p_settings->'overtimeEnabled','grand_final_reset',p_settings->'grandFinalReset'));
 RETURN tournament_operations_calendar_plan(e,p_policy);
END $$;

CREATE FUNCTION tournament_operations_upstream(p_match uuid) RETURNS TABLE(id uuid) LANGUAGE sql STABLE AS $$
 WITH RECURSIVE ancestry(id) AS (SELECT source_id FROM tournament_match_dependencies WHERE target_id=p_match
 UNION SELECT d.source_id FROM tournament_match_dependencies d JOIN ancestry a ON d.target_id=a.id) SELECT id FROM ancestry
$$;

CREATE FUNCTION tournament_match_admission(p_match uuid,p_user uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; w tournament_round_windows%ROWTYPE; starts timestamptz; ends timestamptz; rest_until timestamptz; state text='ready'; event_status text;
BEGIN
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=p_match;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=m.tournament_id;
 IF NOT FOUND OR NOT o.enabled THEN RETURN jsonb_build_object('state','legacy'); END IF;
 SELECT status INTO event_status FROM tournaments WHERE id=m.tournament_id;
 SELECT * INTO w FROM tournament_round_windows WHERE tournament_id=m.tournament_id AND bracket_type=m.bracket_type
  AND round_number=m.round_number AND final_number=CASE WHEN m.bracket_type='grand_final' THEN m.match_number ELSE 0 END;
 starts=coalesce(m.window_opens_at,w.opens_at); ends=coalesce(m.window_closes_at,w.closes_at);
 SELECT max(tm.completed_at)+make_interval(mins=>(o.policy->>'restMinutes')::integer) INTO rest_until FROM tournament_matches tm
 WHERE tm.tournament_id=m.tournament_id AND tm.id<>m.id AND tm.status IN('completed','forfeit')
 AND (tm.player1_participant_id IN(m.player1_participant_id,m.player2_participant_id) OR tm.player2_participant_id IN(m.player1_participant_id,m.player2_participant_id));
 IF event_status<>'in_progress' THEN state=event_status;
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
 RETURN jsonb_build_object('state',state,'opensAt',starts,'closesAt',ends,'restUntil',rest_until,'checkinAt',w.checkin_at,
  'timezone',o.policy->>'timezone','reason',coalesce(m.operations_hold,w.held_reason,o.held_reason),'revision',m.operations_revision);
END $$;

CREATE FUNCTION tournament_operations_match_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o tournament_operations%ROWTYPE; gate jsonb; uid uuid; source uuid; slot integer; pid uuid; w tournament_round_windows%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=NEW.tournament_id AND enabled) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'last_activity_at'-'spectator_count'-'operations_revision')
   IS NOT DISTINCT FROM(to_jsonb(OLD)-'last_activity_at'-'spectator_count'-'operations_revision') THEN
  NEW.operations_revision=OLD.operations_revision; RETURN NEW;
 END IF;
 -- All operational writers use event -> policy -> match lock order.
 PERFORM 1 FROM tournaments WHERE id=NEW.tournament_id FOR UPDATE;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=NEW.tournament_id FOR UPDATE;
 IF TG_OP='UPDATE' THEN
  NEW.operations_revision=OLD.operations_revision+CASE WHEN (to_jsonb(NEW)-'last_activity_at'-'spectator_count'-'operations_revision')
   IS DISTINCT FROM (to_jsonb(OLD)-'last_activity_at'-'spectator_count'-'operations_revision') THEN 1 ELSE 0 END;
  IF NEW.series_game_count<OLD.series_game_count THEN RAISE EXCEPTION 'Accepted game ordinals cannot decrease'; END IF;
  IF (NEW.status='in_progress' AND OLD.status<>'in_progress') OR (NEW.ready_player1 AND NOT OLD.ready_player1) OR (NEW.ready_player2 AND NOT OLD.ready_player2) THEN
   gate=tournament_match_admission(OLD.id);
   IF gate->>'state' NOT IN('ready') THEN RAISE EXCEPTION 'Tournament match unavailable: %',gate->>'state'; END IF;
   -- Locks serialize admissions involving the same player across events.
   FOR uid IN SELECT user_id FROM tournament_participants WHERE id IN(NEW.player1_participant_id,NEW.player2_participant_id) ORDER BY user_id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('tournament_player:'||uid::text,0));
    IF NEW.status='in_progress' OR (NEW.ready_player1 AND uid=(SELECT user_id FROM tournament_participants WHERE id=NEW.player1_participant_id)) OR (NEW.ready_player2 AND uid=(SELECT user_id FROM tournament_participants WHERE id=NEW.player2_participant_id)) THEN
     gate=tournament_match_admission(OLD.id,uid);
     IF gate->>'state'<>'ready' THEN RAISE EXCEPTION 'Tournament match unavailable: %',gate->>'state'; END IF;
    END IF;
   END LOOP;
  END IF;
  IF NEW.series_game_count>OLD.series_game_count THEN
   IF NEW.series_game_count<>OLD.series_game_count+1 THEN RAISE EXCEPTION 'Game ordinal must advance once'; END IF;
   INSERT INTO tournament_game_attempts(tournament_id,match_id,ordinal,generation,runtime_id,before_match,after_match,participants_before)
   SELECT NEW.tournament_id,NEW.id,NEW.series_game_count,OLD.attempt_generation,OLD.nakama_match_id,to_jsonb(OLD),to_jsonb(NEW),
    coalesce(jsonb_agg(to_jsonb(p)),'[]') FROM tournament_participants p WHERE p.id IN(OLD.player1_participant_id,OLD.player2_participant_id);
   IF NEW.status IN('completed','forfeit','tiebreak_pending') THEN NEW.appeal_until=now()+make_interval(mins=>(o.policy->>'appealMinutes')::integer); END IF;
  END IF;
 END IF;
 IF NEW.status='ready' THEN
  SELECT * INTO w FROM tournament_round_windows WHERE tournament_id=NEW.tournament_id AND bracket_type=NEW.bracket_type AND round_number=NEW.round_number AND final_number=CASE WHEN NEW.bracket_type='grand_final' THEN NEW.match_number ELSE 0 END;
  IF o.policy->>'mode'='live' AND NEW.window_opens_at IS NULL THEN
   NEW.window_opens_at=greatest(now(),(SELECT tournament_start FROM tournaments WHERE id=NEW.tournament_id),
    (SELECT max(completed_at)+make_interval(mins=>(o.policy->>'restMinutes')::integer) FROM tournament_matches WHERE tournament_id=NEW.tournament_id AND id<>NEW.id AND status IN('completed','forfeit') AND(NEW.player1_participant_id IN(player1_participant_id,player2_participant_id) OR NEW.player2_participant_id IN(player1_participant_id,player2_participant_id))));
   NEW.window_closes_at=NEW.window_opens_at+make_interval(mins=>(o.policy->>'windowMinutes')::integer);
  END IF;
  NEW.scheduled_time=coalesce(NEW.window_opens_at,w.opens_at);
  NEW.ready_at=greatest(coalesce(NEW.ready_at,now()),coalesce(NEW.window_opens_at,w.opens_at));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_operations_guard BEFORE INSERT OR UPDATE ON tournament_matches FOR EACH ROW EXECUTE FUNCTION tournament_operations_match_guard();

CREATE FUNCTION tournament_operations_match_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.operations_revision<>OLD.operations_revision THEN
  UPDATE tournament_operations SET revision=revision+1,updated_at=now() WHERE tournament_id=NEW.tournament_id AND enabled;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_operations_match_revision AFTER UPDATE ON tournament_matches FOR EACH ROW EXECUTE FUNCTION tournament_operations_match_revision();

CREATE FUNCTION tournament_operations_dependencies() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pid uuid; source uuid; slot integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=NEW.tournament_id AND enabled) THEN RETURN NEW; END IF;
 FOR slot IN 1..2 LOOP
  pid=CASE WHEN slot=1 THEN NEW.player1_participant_id ELSE NEW.player2_participant_id END;
  IF pid IS NULL THEN CONTINUE; END IF;
  INSERT INTO tournament_participant_baselines SELECT p.id,p.tournament_id,to_jsonb(p) FROM tournament_participants p WHERE p.id=pid ON CONFLICT DO NOTHING;
  IF TG_OP='UPDATE' AND pid IS NOT DISTINCT FROM (CASE WHEN slot=1 THEN OLD.player1_participant_id ELSE OLD.player2_participant_id END) THEN CONTINUE; END IF;
  SELECT m.id INTO source FROM tournament_matches m WHERE m.tournament_id=NEW.tournament_id AND m.id<>NEW.id
   AND m.status IN('completed','forfeit','bye') AND pid IN(m.player1_participant_id,m.player2_participant_id)
   AND NOT EXISTS(SELECT 1 FROM tournament_operations_upstream(m.id) a WHERE a.id=NEW.id)
   ORDER BY m.completed_at DESC NULLS LAST,m.created_at DESC,m.id LIMIT 1;
  IF source IS NOT NULL THEN INSERT INTO tournament_match_dependencies VALUES(NEW.tournament_id,source,NEW.id,slot) ON CONFLICT DO NOTHING; END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_operations_dependencies AFTER INSERT OR UPDATE OF player1_participant_id,player2_participant_id ON tournament_matches FOR EACH ROW EXECUTE FUNCTION tournament_operations_dependencies();
