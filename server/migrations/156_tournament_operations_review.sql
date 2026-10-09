-- Repair edge cases found by operations review without modifying prior migrations.
-- Schedules remain constrained even before the bracket engine assigns opponents.
CREATE OR REPLACE FUNCTION tournament_operations_validate_reschedule(p_event uuid,p_window uuid,p_match uuid,p_start timestamptz,p_end timestamptz) RETURNS void LANGUAGE plpgsql STABLE AS $$
DECLARE o tournament_operations%ROWTYPE; w tournament_round_windows%ROWTYPE; day date; daily integer;
BEGIN
 PERFORM tournament_operations_validate_window(p_event,p_start,p_end);
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=p_event AND enabled;
 SELECT * INTO STRICT w FROM tournament_round_windows WHERE id=p_window AND tournament_id=p_event;
 IF o.policy->>'mode'<>'multi_day' THEN RETURN; END IF;
 IF EXISTS(
  SELECT 1 FROM tournament_round_windows other
  LEFT JOIN LATERAL(SELECT max(m.window_closes_at) closes_at,min(m.window_opens_at) opens_at FROM tournament_matches m
   WHERE m.tournament_id=p_event AND m.bracket_type=other.bracket_type AND m.round_number=other.round_number
    AND(other.final_number=0 OR m.match_number=other.final_number) AND m.status NOT IN('completed','forfeit','bye')) actual ON true
  WHERE other.tournament_id=p_event AND((other.wave<w.wave AND greatest(other.closes_at,actual.closes_at)+make_interval(mins=>(o.policy->>'restMinutes')::integer)>p_start)
   OR(other.wave>w.wave AND least(other.opens_at,actual.opens_at)<p_end+make_interval(mins=>(o.policy->>'restMinutes')::integer)))) THEN
  RAISE EXCEPTION 'Reschedule dependent earlier or later rounds first, keeping minimum rest';
 END IF;
 day=(p_start AT TIME ZONE(o.policy->>'timezone'))::date;
 SELECT count(DISTINCT wave) INTO daily FROM(
  SELECT wave FROM tournament_round_windows WHERE tournament_id=p_event AND(p_match IS NOT NULL OR id<>p_window)
   AND(opens_at AT TIME ZONE(o.policy->>'timezone'))::date=day
  UNION ALL SELECT rw.wave FROM tournament_matches m JOIN tournament_round_windows rw ON rw.tournament_id=m.tournament_id
   AND rw.bracket_type=m.bracket_type AND rw.round_number=m.round_number AND(rw.final_number=0 OR rw.final_number=m.match_number)
   WHERE m.tournament_id=p_event AND m.status NOT IN('completed','forfeit','bye')
    AND((p_match IS NOT NULL AND m.id<>p_match) OR(p_match IS NULL AND rw.id<>p_window))
    AND(m.window_opens_at AT TIME ZONE(o.policy->>'timezone'))::date=day
  UNION ALL SELECT w.wave
 ) scheduled;
 IF daily>(o.policy->>'roundsPerDay')::integer THEN RAISE EXCEPTION 'The new date exceeds the published daily wave limit'; END IF;
END $$;

-- Releasing a review starts a fresh attendance period only after rest/appeals.
CREATE OR REPLACE FUNCTION tournament_operations_refresh_attendance(p_event uuid,p_matches uuid[]) RETURNS void LANGUAGE plpgsql AS $$
DECLARE m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; gate jsonb; earliest timestamptz; appeal timestamptz;
BEGIN
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=p_event AND enabled;
 FOR m IN SELECT * FROM tournament_matches WHERE tournament_id=p_event AND id=ANY(p_matches) AND status='ready' ORDER BY id FOR UPDATE LOOP
  gate=tournament_match_admission(m.id);
  IF gate->>'state' IN('held','disputed','participant_unavailable','player_busy') THEN CONTINUE; END IF;
  SELECT max(a.appeal_until) INTO appeal FROM tournament_matches a WHERE a.id IN(SELECT id FROM tournament_operations_upstream(m.id));
  earliest=greatest(now(),(gate->>'opensAt')::timestamptz,(gate->>'restUntil')::timestamptz,appeal);
  IF (gate->>'closesAt') IS NULL OR (gate->>'closesAt')::timestamptz<earliest+make_interval(mins=>(o.policy->>'noShowMinutes')::integer) THEN
   RAISE EXCEPTION 'Reschedule affected matches before releasing attendance from this review';
  END IF;
  UPDATE tournament_matches SET ready_at=earliest,ready_player1=false,ready_player2=false WHERE id=m.id;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_schedule_key(p_match uuid) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT m.id::text||':'||m.attempt_generation||':'||coalesce(m.ready_at::text,'')||':'||coalesce(tournament_match_admission(m.id)->>'opensAt','') FROM tournament_matches m WHERE m.id=p_match
$$;


CREATE OR REPLACE FUNCTION tournament_operations_detail(p_event uuid,p_user uuid DEFAULT NULL,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE o tournament_operations%ROWTYPE; result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM tournaments WHERE id=p_event) THEN RAISE EXCEPTION 'Tournament not found'; END IF;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=p_event;
 result=jsonb_build_object('tournamentId',p_event,'enabled',coalesce(o.enabled,false),'revision',coalesce(o.revision,0),
  'policy',o.policy,'heldReason',o.held_reason,'outageAt',o.outage_at,'publicationState',o.publication_state,
  'publicationDueAt',o.publication_due_at,'publicationVersion',coalesce(o.publication_version,0),'archivedAt',o.archived_at,'serverNow',now(),
  'windows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'bracketType',w.bracket_type,'roundNumber',w.round_number,'finalNumber',w.final_number,
   'wave',w.wave,'opensAt',CASE WHEN o.policy->>'mode'='live' THEN coalesce(actual.opens_at,w.opens_at) ELSE w.opens_at END,
   'closesAt',CASE WHEN o.policy->>'mode'='live' THEN coalesce(actual.closes_at,w.closes_at) ELSE w.closes_at END,'checkinAt',CASE WHEN o.policy->>'mode'='live' THEN coalesce(actual.opens_at-make_interval(mins=>(o.policy->>'checkinMinutes')::integer),w.checkin_at) ELSE w.checkin_at END,'heldReason',w.held_reason,'revision',w.revision) ORDER BY w.wave,w.bracket_type,w.final_number)
   FROM tournament_round_windows w LEFT JOIN LATERAL(SELECT min(m.window_opens_at) opens_at,max(m.window_closes_at) closes_at FROM tournament_matches m
    WHERE m.tournament_id=w.tournament_id AND m.bracket_type=w.bracket_type AND m.round_number=w.round_number AND (w.final_number=0 OR m.match_number=w.final_number)) actual ON true
   WHERE w.tournament_id=p_event),'[]'),
  'matches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'bracketType',m.bracket_type,'roundNumber',m.round_number,'matchNumber',m.match_number,
   'status',m.status,'revision',m.operations_revision,'hold',m.operations_hold,'generation',m.attempt_generation,
   'player1Id',p1.user_id,'player2Id',p2.user_id,'player1Name',coalesce(u1.display_name,u1.username),
   'player2Name',coalesce(u2.display_name,u2.username),'admission',tournament_match_admission(m.id,CASE WHEN p_admin THEN NULL ELSE p_user END),
   'appealUntil',m.appeal_until,'bestOf',m.best_of,'wins1',m.series_wins_player1,'wins2',m.series_wins_player2) ORDER BY m.bracket_type,m.round_number,m.match_number)
   FROM tournament_matches m LEFT JOIN tournament_participants p1 ON p1.id=m.player1_participant_id LEFT JOIN users u1 ON u1.id=p1.user_id
   LEFT JOIN tournament_participants p2 ON p2.id=m.player2_participant_id LEFT JOIN users u2 ON u2.id=p2.user_id
   WHERE m.tournament_id=p_event AND(p_admin OR p_user IN(p1.user_id,p2.user_id))),'[]'),
  'checkins',coalesce((SELECT jsonb_agg(local_date ORDER BY local_date) FROM tournament_day_checkins WHERE tournament_id=p_event AND user_id=p_user),'[]'),
  'availability',coalesce((SELECT windows FROM tournament_availability WHERE tournament_id=p_event AND user_id=p_user),'[]'),
  'cases',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'matchId',c.match_id,'openedBy',c.opened_by,'kind',c.kind,'status',c.status,
    'description',c.description,'evidence',c.evidence,'assignedAdminId',c.assigned_admin_id,'resolution',c.resolution,'revision',c.revision,'createdAt',c.created_at,
    'notes',coalesce((SELECT jsonb_agg(jsonb_build_object('authorId',n.author_id,'body',n.body,'evidence',n.evidence,'createdAt',n.created_at) ORDER BY n.created_at,n.id) FROM tournament_case_notes n WHERE n.case_id=c.id),'[]')) ORDER BY c.created_at DESC)
   FROM tournament_cases c WHERE c.tournament_id=p_event AND(p_admin OR c.opened_by=p_user)),'[]'),
  'publications',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY version DESC) FROM tournament_publications v WHERE tournament_id=p_event),'[]'));
 IF p_admin THEN
  result=result||jsonb_build_object('staff',coalesce((SELECT jsonb_agg(jsonb_build_object('adminId',s.admin_id,'name',a.display_name,'role',s.role,'active',a.is_active)) FROM tournament_staff s JOIN admin_users a ON a.id=s.admin_id WHERE s.tournament_id=p_event),'[]'),
   'availableStaff',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',display_name,'level',admin_level) ORDER BY display_name,id) FROM admin_users WHERE is_active),'[]'),
   'timeline',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY created_at DESC) FROM(SELECT operation_id,actor_id,action,reason,created_at FROM tournament_operation_receipts WHERE tournament_id=p_event ORDER BY created_at DESC LIMIT 100) r),'[]'),
   'delivery',jsonb_build_object('pending',(SELECT count(*) FROM tournament_operations_outbox WHERE tournament_id=p_event AND delivered_at IS NULL AND cancelled_at IS NULL),
    'telegram',coalesce((SELECT jsonb_object_agg(status,n) FROM(SELECT telegram_status status,count(*) n FROM tournament_operations_outbox WHERE tournament_id=p_event AND cancelled_at IS NULL GROUP BY telegram_status) counts),'{}'),
    'realtime',coalesce((SELECT jsonb_object_agg(status,n) FROM(SELECT realtime_status status,count(*) n FROM tournament_operations_outbox WHERE tournament_id=p_event AND cancelled_at IS NULL GROUP BY realtime_status) counts),'{}'),
    'delivered',(SELECT count(*) FROM tournament_operations_outbox WHERE tournament_id=p_event AND delivered_at IS NOT NULL),
    'failed',(SELECT count(*) FROM tournament_operations_outbox WHERE tournament_id=p_event AND delivered_at IS NULL AND cancelled_at IS NULL AND last_error IS NOT NULL)),
   'rewardAdjustments',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY publication_version DESC,user_id) FROM tournament_reward_adjustments a WHERE tournament_id=p_event),'[]'),
   'templates',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'policy',policy,'eventSettings',event_settings) ORDER BY name) FROM tournament_operation_templates),'[]'),
   'availabilityResponses',coalesce((SELECT jsonb_agg(jsonb_build_object('userId',a.user_id,'name',coalesce(u.display_name,u.username),'windows',a.windows,'updatedAt',a.updated_at)) FROM tournament_availability a JOIN users u ON u.id=a.user_id WHERE a.tournament_id=p_event),'[]'),
   'waitlist',coalesce((SELECT jsonb_agg(jsonb_build_object('userId',w.user_id,'position',w.position,'status',w.status,'name',coalesce(u.display_name,u.username)) ORDER BY w.position) FROM tournament_waitlist w JOIN users u ON u.id=w.user_id WHERE w.tournament_id=p_event),'[]'));
 END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_authorize(p_event uuid,p_actor uuid,p_telegram bigint,p_super boolean,p_action text) RETURNS void LANGUAGE plpgsql STABLE AS $$
DECLARE required_role text;
BEGIN
 IF p_super THEN RETURN; END IF;
 required_role=CASE WHEN p_action IN('configure','reschedule_match','reschedule_round','hold_round','release_round','announce','template','resume_event','recover_outage') THEN 'scheduler'
  WHEN p_action IN('replay','adjudicate','participant','publish','resolve_reward','archive','unarchive','cancel') THEN 'results_manager' ELSE 'referee' END;
 IF p_action='staff' THEN RAISE EXCEPTION 'Only a super admin may assign event staff'; END IF;
 IF p_action='configure' AND EXISTS(SELECT 1 FROM tournaments WHERE id=p_event AND created_by=p_actor AND status IN('upcoming','registration')) THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM tournament_staff s JOIN admin_users a ON a.id=s.admin_id WHERE s.tournament_id=p_event AND a.telegram_id=p_telegram AND a.is_active AND s.role=required_role) THEN
  RAISE EXCEPTION 'Event role required: %',required_role;
 END IF;
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_mutate(p_actor uuid,p_telegram bigint,p_super boolean,p_request jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; o tournament_operations%ROWTYPE; m tournament_matches%ROWTYPE; w tournament_round_windows%ROWTYPE;
 receipt tournament_operation_receipts%ROWTYPE; op uuid=(p_request->>'operationId')::uuid; event uuid=(p_request->>'tournamentId')::uuid;
 action text=p_request->>'action'; reason text=btrim(p_request->>'reason'); d jsonb=coalesce(p_request->'data','{}'); plan jsonb; before_data jsonb; response jsonb;
 starts timestamptz; ends timestamptz; shift interval; extras jsonb='{}'; case_row tournament_cases%ROWTYPE; target uuid; affected uuid[];
BEGIN
 IF op IS NULL OR event IS NULL OR reason IS NULL OR length(reason) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Operation ID, tournament and reason required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tournament_operation:'||op::text,0));
 SELECT * INTO receipt FROM tournament_operation_receipts WHERE operation_id=op;
 IF FOUND THEN
  IF receipt.actor_id<>p_actor OR receipt.request_hash<>p_hash THEN RAISE EXCEPTION 'Operation ID reused with different request'; END IF;
  RETURN receipt.response;
 END IF;
 SELECT * INTO STRICT e FROM tournaments WHERE id=event FOR UPDATE;
 PERFORM tournament_operations_authorize(event,p_actor,p_telegram,p_super,action);
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=event FOR UPDATE;
 IF coalesce(o.revision,0) IS DISTINCT FROM (p_request->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'Tournament changed; refresh and review again'; END IF;
 before_data=coalesce(to_jsonb(o),'{}');
 IF action='configure' THEN
  IF e.status NOT IN('upcoming','registration') OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=event AND (series_game_count>0 OR status='in_progress')) THEN RAISE EXCEPTION 'Operations rules must be set before play'; END IF;
  IF EXISTS(SELECT 1 FROM season_championships WHERE tournament_id=event AND state NOT IN('draft','cancelled')) THEN RAISE EXCEPTION 'Published season final rules must be revised through the season review workflow'; END IF;
  plan=tournament_operations_calendar(event,d->'policy');
  INSERT INTO tournament_operations(tournament_id,policy,created_by) VALUES(event,plan->'policy',p_actor)
  ON CONFLICT(tournament_id) DO UPDATE SET policy=excluded.policy,enabled=true;
  PERFORM tournament_operations_apply_calendar(event,plan);
  IF plan#>>'{policy,mode}'='multi_day' THEN
   IF EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=event AND is_bot) THEN RAISE EXCEPTION 'Multi-day events require a human roster'; END IF;
   UPDATE tournaments SET bot_policy=coalesce(bot_policy,'{}')||'{"enabled":false,"fillOnStart":false,"replaceMissingBeforeMatch":false}' WHERE id=event;
  END IF;
 ELSIF action IN('archive','unarchive') THEN
  IF action='archive' AND e.status NOT IN('completed','cancelled') THEN RAISE EXCEPTION 'Only finished or cancelled events can be archived'; END IF;
  INSERT INTO tournament_operations(tournament_id,policy,enabled,created_by) VALUES(event,tournament_operations_policy('{}'),false,p_actor) ON CONFLICT DO NOTHING;
  UPDATE tournament_operations SET archived_at=CASE WHEN action='archive' THEN now() ELSE NULL END WHERE tournament_id=event;
 ELSE
  IF o.tournament_id IS NULL OR NOT o.enabled THEN RAISE EXCEPTION 'Configure tournament operations first'; END IF;
  IF action IN('hold_match','release_match','reschedule_match') THEN
   SELECT * INTO STRICT m FROM tournament_matches WHERE id=(d->>'matchId')::uuid AND tournament_id=event FOR UPDATE;
   before_data=before_data||jsonb_build_object('match',to_jsonb(m));
   IF m.status IN('completed','bye','forfeit') THEN RAISE EXCEPTION 'Resolved match requires a reviewed replay'; END IF;
   IF action='hold_match' THEN UPDATE tournament_matches SET operations_hold=reason WHERE id=m.id;
   ELSIF action='release_match' THEN
    IF (tournament_match_admission(m.id)->>'closesAt')::timestamptz<=now()+make_interval(mins=>(o.policy->>'noShowMinutes')::integer) THEN RAISE EXCEPTION 'Reschedule this match before releasing its hold'; END IF;
    UPDATE tournament_matches SET operations_hold=NULL,ready_at=now(),ready_player1=false,ready_player2=false WHERE id=m.id;
    PERFORM tournament_operations_refresh_attendance(event,ARRAY[m.id]);
   ELSE
    IF m.status='in_progress' THEN RAISE EXCEPTION 'Recover the running attempt before rescheduling'; END IF;
    starts=(d->>'opensAt')::timestamptz; ends=(d->>'closesAt')::timestamptz;
    SELECT * INTO STRICT w FROM tournament_round_windows WHERE tournament_id=event AND bracket_type=m.bracket_type AND round_number=m.round_number AND final_number=CASE WHEN m.bracket_type='grand_final' THEN m.match_number ELSE 0 END;
    PERFORM tournament_operations_validate_reschedule(event,w.id,m.id,starts,ends);
    IF EXISTS(SELECT 1 FROM tournament_match_dependencies dep JOIN tournament_matches prior ON prior.id=dep.source_id WHERE dep.target_id=m.id AND coalesce(prior.completed_at,prior.window_closes_at,(tournament_match_admission(prior.id)->>'closesAt')::timestamptz)+make_interval(mins=>(o.policy->>'restMinutes')::integer)>starts)
     OR EXISTS(SELECT 1 FROM tournament_match_dependencies dep JOIN tournament_matches later ON later.id=dep.target_id WHERE dep.source_id=m.id AND coalesce(later.window_opens_at,(tournament_match_admission(later.id)->>'opensAt')::timestamptz)<ends+make_interval(mins=>(o.policy->>'restMinutes')::integer)) THEN RAISE EXCEPTION 'Allow minimum rest between dependent matches; reschedule later rounds first'; END IF;
    UPDATE tournament_matches SET window_opens_at=starts,window_closes_at=ends,scheduled_time=starts,ready_at=starts,ready_player1=false,ready_player2=false WHERE id=m.id;
   END IF;
   UPDATE tournament_operations_outbox SET cancelled_at=now() WHERE tournament_id=event AND cancelled_at IS NULL AND body->>'matchId'=m.id::text;
   PERFORM tournament_operations_notice(event,op::text,action,jsonb_build_object('reason',reason,'opensAt',starts,'closesAt',ends),m.id);
  ELSIF action IN('hold_round','release_round','reschedule_round') THEN
   SELECT * INTO STRICT w FROM tournament_round_windows WHERE id=(d->>'windowId')::uuid AND tournament_id=event FOR UPDATE;
   before_data=before_data||jsonb_build_object('round',to_jsonb(w));
   IF action='hold_round' THEN UPDATE tournament_round_windows SET held_reason=reason,revision=revision+1 WHERE id=w.id;
   ELSIF action='release_round' THEN
    IF w.closes_at<=now()+make_interval(mins=>(o.policy->>'noShowMinutes')::integer) THEN RAISE EXCEPTION 'Reschedule this round before releasing its hold'; END IF;
    UPDATE tournament_round_windows SET held_reason=NULL,revision=revision+1 WHERE id=w.id;
    UPDATE tournament_matches SET ready_at=now(),ready_player1=false,ready_player2=false WHERE tournament_id=event AND bracket_type=w.bracket_type AND round_number=w.round_number AND(w.final_number=0 OR match_number=w.final_number) AND status IN('pending','ready');
    SELECT array_agg(id) INTO affected FROM tournament_matches WHERE tournament_id=event AND bracket_type=w.bracket_type AND round_number=w.round_number AND(w.final_number=0 OR match_number=w.final_number);
    PERFORM tournament_operations_refresh_attendance(event,affected);
   ELSE
    IF EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=event AND bracket_type=w.bracket_type AND round_number=w.round_number AND(w.final_number=0 OR match_number=w.final_number) AND status='in_progress') THEN RAISE EXCEPTION 'A game is running in this round; reschedule individual unfinished matches'; END IF;
    starts=(d->>'opensAt')::timestamptz; ends=(d->>'closesAt')::timestamptz;
    PERFORM tournament_operations_validate_reschedule(event,w.id,NULL,starts,ends);
    IF EXISTS(SELECT 1 FROM tournament_round_windows WHERE tournament_id=event AND ((wave<w.wave AND closes_at+make_interval(mins=>(o.policy->>'restMinutes')::integer)>starts) OR(wave>w.wave AND opens_at<ends+make_interval(mins=>(o.policy->>'restMinutes')::integer)))) THEN RAISE EXCEPTION 'Round window overlaps a dependent wave; move later rounds first'; END IF;
    UPDATE tournament_round_windows SET opens_at=starts,closes_at=ends,checkin_at=starts-make_interval(mins=>(o.policy->>'checkinMinutes')::integer),revision=revision+1 WHERE id=w.id;
    UPDATE tournament_matches SET window_opens_at=starts,window_closes_at=ends,scheduled_time=starts,ready_at=starts,ready_player1=false,ready_player2=false WHERE tournament_id=event AND bracket_type=w.bracket_type AND round_number=w.round_number AND(w.final_number=0 OR match_number=w.final_number) AND status IN('pending','ready');
   END IF;
   PERFORM tournament_operations_notice(event,op::text,action,jsonb_build_object('reason',reason,'windowId',w.id,'opensAt',starts,'closesAt',ends));
  ELSIF action='hold_event' THEN
   IF e.status NOT IN('in_progress','paused') THEN RAISE EXCEPTION 'Event is not running'; END IF;
   UPDATE tournament_operations SET held_reason=reason WHERE tournament_id=event;
  ELSIF action IN('resume_event','recover_outage') THEN
   IF action='recover_outage' AND o.outage_at IS NULL THEN RAISE EXCEPTION 'No outage requires recovery'; END IF;
   PERFORM tournament_operations_apply_recovery(event,(d->>'extendMinutes')::integer,(d->>'asOf')::timestamptz,d->>'impactHash');
   UPDATE tournament_operations SET held_reason=NULL,outage_at=NULL WHERE tournament_id=event;
   PERFORM tournament_operations_notice(event,op::text,action,jsonb_build_object('reason',reason,'extensionMinutes',d->'extendMinutes'));
  ELSIF action='staff' THEN
   target=(d->>'adminId')::uuid;
   IF d->>'role' NOT IN('referee','scheduler','results_manager') OR NOT EXISTS(SELECT 1 FROM admin_users WHERE id=target AND(is_active OR coalesce((d->>'remove')::boolean,false))) THEN RAISE EXCEPTION 'Choose an active administrator and role'; END IF;
   IF coalesce((d->>'remove')::boolean,false) THEN DELETE FROM tournament_staff WHERE tournament_id=event AND admin_id=target AND role=d->>'role';
   ELSE INSERT INTO tournament_staff VALUES(event,target,d->>'role',p_actor) ON CONFLICT DO NOTHING; END IF;
  ELSIF action IN('resolve_case','assign_case') THEN
   SELECT * INTO STRICT case_row FROM tournament_cases WHERE id=(d->>'caseId')::uuid AND tournament_id=event FOR UPDATE;
   IF case_row.status<>'open' THEN RAISE EXCEPTION 'Case is already closed'; END IF;
   IF action='assign_case' THEN
    target=(d->>'adminId')::uuid;
    IF NOT EXISTS(SELECT 1 FROM tournament_staff s JOIN admin_users a ON a.id=s.admin_id WHERE s.tournament_id=event AND s.role='referee' AND a.id=target AND a.is_active) THEN RAISE EXCEPTION 'Choose an assigned event referee'; END IF;
    UPDATE tournament_cases SET assigned_admin_id=target,revision=revision+1 WHERE id=case_row.id;
   ELSE
    IF NOT p_super AND case_row.assigned_admin_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM admin_users WHERE id=case_row.assigned_admin_id AND telegram_id=p_telegram) THEN RAISE EXCEPTION 'Only the assigned referee may resolve this case'; END IF;
    IF d->>'status' NOT IN('resolved','dismissed') THEN RAISE EXCEPTION 'Choose a case resolution'; END IF;
    UPDATE tournament_cases SET status=d->>'status',resolution=reason,resolved_by=p_actor,resolved_at=now(),revision=revision+1 WHERE id=case_row.id;
    INSERT INTO tournament_case_notes(case_id,author_id,body) VALUES(case_row.id,p_actor,reason);
    IF case_row.kind IN('technical','dispute','attendance') THEN
     SELECT array_agg(id) INTO affected FROM tournament_matches related WHERE related.tournament_id=event AND(related.id=case_row.match_id OR case_row.match_id IN(SELECT id FROM tournament_operations_upstream(related.id)));
     PERFORM tournament_operations_refresh_attendance(event,affected);
    END IF;
   END IF;
   PERFORM tournament_operations_notice(event,op::text,action,jsonb_build_object('caseId',case_row.id,'status',d->>'status'),case_row.match_id);
  ELSIF action='announce' THEN
   IF length(d->>'message') NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Announcement must contain 5–1000 characters'; END IF;
   IF d->>'matchId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tournament_matches WHERE id=(d->>'matchId')::uuid AND tournament_id=event) THEN RAISE EXCEPTION 'Match does not belong to tournament'; END IF;
   IF d->>'windowId' IS NOT NULL AND NOT EXISTS(SELECT 1 FROM tournament_round_windows WHERE id=(d->>'windowId')::uuid AND tournament_id=event) THEN RAISE EXCEPTION 'Round does not belong to tournament'; END IF;
   IF d->>'windowId' IS NOT NULL AND d->>'matchId' IS NOT NULL THEN RAISE EXCEPTION 'Choose one announcement audience'; END IF;
   PERFORM tournament_operations_notice(event,op::text,action,jsonb_build_object('message',d->>'message','windowId',d->>'windowId'),(d->>'matchId')::uuid);
  ELSIF action='template' THEN
   INSERT INTO tournament_operation_templates(name,policy,event_settings,created_by) VALUES(d->>'name',o.policy,
    jsonb_build_object('name',e.name,'description',e.description,'format',e.format,'bracketSize',e.bracket_size,'category',e.category,'questionCount',e.question_count,
     'timePerQuestionMs',e.time_per_question_ms,'ratingSource',e.rating_source,'ratingTopic',e.rating_topic,'eligibilityMode',e.eligibility_mode,
     'matchRatingMode',e.match_rating_mode,'minMmr',e.min_mmr,'maxMmr',e.max_mmr,'overtimeEnabled',e.overtime_enabled,
     'allowSpectators',e.allow_spectators,'progressionEligible',e.progression_eligible,'questionPoolIds',e.question_pool_ids,'bestOfByRound',e.best_of_by_round,'grandFinalReset',e.grand_final_reset,'seedingMode',e.seeding_mode,'rewards',e.rewards,'botPolicy',e.bot_policy),p_actor);
  ELSIF action='publish' THEN
   IF o.publication_state NOT IN('provisional','correcting') THEN RAISE EXCEPTION 'Results are not ready for publication'; END IF;
   IF EXISTS(SELECT 1 FROM tournament_cases WHERE tournament_id=event AND status='open') OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=event AND appeal_until>now()) THEN RAISE EXCEPTION 'Resolve open cases and wait for appeals before publishing'; END IF;
   IF o.held_reason IS NOT NULL OR o.outage_at IS NOT NULL THEN RAISE EXCEPTION 'Resolve the event hold before publication'; END IF;
   UPDATE tournament_operations SET publication_authorized=true WHERE tournament_id=event;
  ELSIF action='resolve_reward' THEN
   IF d->>'status' NOT IN('applied','waived') THEN RAISE EXCEPTION 'Choose applied or waived with reconciliation evidence'; END IF;
   UPDATE tournament_reward_adjustments SET status=d->>'status',resolution=reason,resolved_by=p_actor,resolved_at=now()
    WHERE id=(d->>'adjustmentId')::uuid AND tournament_id=event AND status='pending';
   IF NOT FOUND THEN RAISE EXCEPTION 'Reward adjustment already resolved or unavailable'; END IF;
  ELSIF action='participant' THEN
   extras=tournament_operations_departure(event,(d->>'participantId')::uuid,d->>'status',p_actor,reason);
  ELSIF action='cancel' THEN
   IF e.status IN('completed','cancelled') THEN RAISE EXCEPTION 'Tournament is already finished'; END IF;
   SELECT jsonb_build_object('runtimeIds',coalesce(jsonb_agg(runtime_id) FILTER(WHERE runtime_id IS NOT NULL),'[]')) INTO extras FROM cancel_tournament(event);
   UPDATE tournament_matches SET status='forfeit',forfeit_reason='tournament_cancelled',completed_at=now(),nakama_match_id=NULL WHERE tournament_id=event AND status='tiebreak_pending';
   UPDATE tournament_operations_outbox SET cancelled_at=now() WHERE tournament_id=event AND cancelled_at IS NULL;
   PERFORM tournament_operations_notice(event,op::text,action,jsonb_build_object('reason',reason));
  ELSE RAISE EXCEPTION 'Unknown tournament operations action'; END IF;
 END IF;
 UPDATE tournament_operations SET revision=revision+1,updated_at=now() WHERE tournament_id=event;
 response=jsonb_build_object('success',true,'tournamentId',event,'operationId',op,'revision',(SELECT revision FROM tournament_operations WHERE tournament_id=event))||extras;
 INSERT INTO tournament_operation_receipts VALUES(op,event,p_actor,action,p_hash,reason,before_data,response,now());
 RETURN response;
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_schedule_notices(p_match uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; gate jsonb; key text; body jsonb; n integer=0; opens timestamptz; closes timestamptz; base_key text; cancelled integer;
BEGIN
 SELECT * INTO m FROM tournament_matches WHERE id=p_match;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=m.tournament_id AND enabled;
 IF NOT FOUND THEN RETURN -1; END IF;
 PERFORM 1 FROM tournaments WHERE id=m.tournament_id FOR UPDATE;
 SELECT * INTO m FROM tournament_matches WHERE id=p_match;
 IF m.status<>'ready' OR m.player1_participant_id IS NULL OR m.player2_participant_id IS NULL THEN RETURN 0; END IF;
 gate=tournament_match_admission(m.id);opens=(gate->>'opensAt')::timestamptz;closes=(gate->>'closesAt')::timestamptz;
 IF opens IS NULL OR closes<=now() OR gate->>'state' IN('held','disputed','participant_unavailable') THEN RETURN 0; END IF;
 base_key=tournament_operations_schedule_key(m.id);
 IF EXISTS(SELECT 1 FROM tournament_operations_outbox WHERE tournament_id=m.tournament_id AND dedupe_key LIKE 'pairing:'||base_key||'%' AND cancelled_at IS NULL) THEN RETURN 0; END IF;
 SELECT count(*) INTO cancelled FROM tournament_operations_outbox WHERE tournament_id=m.tournament_id AND dedupe_key LIKE 'pairing:'||base_key||'%' AND cancelled_at IS NOT NULL;
 key=base_key||':repeat:'||cancelled;
 body=jsonb_build_object('opensAt',gate->>'opensAt','closesAt',gate->>'closesAt','timezone',o.policy->>'timezone','roundNumber',m.round_number,'bracketType',m.bracket_type);
 n=n+tournament_operations_notice(m.tournament_id,'pairing:'||key,'pairing',body,m.id);
 IF (o.policy->>'checkinMinutes')::integer>0 THEN
  n=n+tournament_operations_notice(m.tournament_id,'checkin:'||key,'checkin',body||jsonb_build_object('date',(opens AT TIME ZONE(o.policy->>'timezone'))::date),m.id,opens-make_interval(mins=>(o.policy->>'checkinMinutes')::integer));
 END IF;
 n=n+tournament_operations_notice(m.tournament_id,'open:'||key,'window_open',body,m.id,opens);
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_maintenance(p_limit integer DEFAULT 50) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE previous timestamptz; e record; candidate record; o tournament_operations%ROWTYPE; m tournament_matches%ROWTYPE;
 gate jsonb; deadline timestamptz; req jsonb; op uuid; system_actor uuid='00000000-0000-0000-0000-000000000000';
 held integer=0; rulings integer=0; cases integer=0; delivered integer=0; reminder integer=0; notice record; err text;
BEGIN
 SELECT last_seen_at INTO previous FROM tournament_operations_heartbeat WHERE id=true FOR UPDATE;
 UPDATE tournament_operations_heartbeat SET last_seen_at=now() WHERE id=true;
 FOR e IN SELECT t.id FROM tournaments t JOIN tournament_operations event_ops ON event_ops.tournament_id=t.id
  WHERE event_ops.enabled AND t.status IN('in_progress','paused') AND event_ops.outage_at IS NULL 
   AND now()-greatest(previous,event_ops.created_at)>make_interval(secs=>(event_ops.policy->>'outageSeconds')::integer) ORDER BY t.id LOOP
  PERFORM 1 FROM tournaments WHERE id=e.id FOR UPDATE;
  UPDATE tournament_operations SET outage_at=greatest(previous,created_at),held_reason='Service interruption: review deadlines before resuming',revision=revision+1 WHERE tournament_id=e.id AND outage_at IS NULL;
  held=held+1;
  PERFORM tournament_operations_notice(e.id,'outage:'||previous::text,'outage',jsonb_build_object('since',previous));
 END LOOP;
 FOR candidate IN SELECT games.id,games.tournament_id FROM tournament_matches games JOIN tournaments t ON t.id=games.tournament_id
  JOIN tournament_operations event_ops ON event_ops.tournament_id=t.id
  WHERE event_ops.enabled AND t.status='in_progress' AND games.status='ready' AND event_ops.held_reason IS NULL AND event_ops.outage_at IS NULL AND games.operations_hold IS NULL
  AND tournament_match_admission(games.id)->>'state' IN('ready','deadline_passed')
  AND least((tournament_match_admission(games.id)->>'closesAt')::timestamptz, greatest(games.ready_at,(tournament_match_admission(games.id)->>'opensAt')::timestamptz)+make_interval(mins=>(event_ops.policy->>'noShowMinutes')::integer))<=now()
  ORDER BY games.ready_at NULLS LAST,games.id LIMIT greatest(1,least(p_limit,200)) LOOP
  PERFORM 1 FROM tournaments WHERE id=candidate.tournament_id FOR UPDATE;
  SELECT * INTO o FROM tournament_operations WHERE tournament_id=candidate.tournament_id FOR UPDATE;
  SELECT * INTO m FROM tournament_matches WHERE id=candidate.id FOR UPDATE;
  IF m.status<>'ready' THEN CONTINUE; END IF;
  gate=tournament_match_admission(m.id);
  IF gate->>'state' NOT IN('ready','deadline_passed') THEN CONTINUE; END IF;
  deadline=least((gate->>'closesAt')::timestamptz,greatest(m.ready_at,(gate->>'opensAt')::timestamptz)+make_interval(mins=>(o.policy->>'noShowMinutes')::integer));
  IF deadline IS NULL OR deadline>now() THEN CONTINUE; END IF;
  IF (gate->>'closesAt')::timestamptz<=greatest(m.ready_at,(gate->>'opensAt')::timestamptz) THEN
   INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
    VALUES(m.tournament_id,m.id,system_actor,'technical','The playing window ended before this series became available. Reschedule it without an attendance penalty.') ON CONFLICT DO NOTHING;
   IF FOUND THEN UPDATE tournament_operations SET revision=revision+1 WHERE tournament_id=m.tournament_id; cases=cases+1; END IF;
  ELSIF m.ready_player1 IS DISTINCT FROM m.ready_player2 THEN
   op=gen_random_uuid();
   req=jsonb_build_object('operationId',op,'tournamentId',m.tournament_id,'expectedRevision',o.revision,'reason','Attendance deadline passed; one player was ready',
    'data',jsonb_build_object('matchId',m.id,'winnerSlot',CASE WHEN m.ready_player1 THEN 1 ELSE 2 END,'player1Score',0,'player2Score',0));
   PERFORM tournament_operations_adjudicate(system_actor,NULL,true,req,encode(digest(req::text,'sha256'),'hex'));rulings=rulings+1;
  ELSE
   INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
    VALUES(m.tournament_id,m.id,system_actor,CASE WHEN m.ready_player1 THEN 'technical' ELSE 'attendance' END,
    CASE WHEN m.ready_player1 THEN 'Both players were ready but a game did not start. Review the runtime before replaying.' ELSE 'Both players missed the attendance deadline. A referee must review; seeding does not decide the winner.' END) ON CONFLICT DO NOTHING;
   IF FOUND THEN UPDATE tournament_operations SET revision=revision+1 WHERE tournament_id=m.tournament_id; cases=cases+1; END IF;
  END IF;
 END LOOP;
 -- Per-match schedules include individual overrides and protect future pairings.
 FOR candidate IN SELECT games.id FROM tournament_matches games JOIN tournaments t ON t.id=games.tournament_id
  JOIN tournament_operations event_ops ON event_ops.tournament_id=t.id
  WHERE event_ops.enabled AND t.status='in_progress' AND games.status='ready'
   AND event_ops.held_reason IS NULL AND event_ops.outage_at IS NULL AND games.operations_hold IS NULL
   AND tournament_match_admission(games.id)->>'state' IN('ready','scheduled','rest','appeal_window')
   AND NOT EXISTS(SELECT 1 FROM tournament_operations_outbox queued WHERE queued.tournament_id=games.tournament_id
    AND queued.dedupe_key LIKE 'pairing:'||tournament_operations_schedule_key(games.id)||'%' AND queued.cancelled_at IS NULL)
  ORDER BY games.ready_at NULLS LAST,games.id LIMIT greatest(1,least(p_limit,200)) LOOP
  reminder=reminder+tournament_operations_schedule_notices(candidate.id);
 END LOOP;
 -- Cancel queued reminders when a match is held, finished, or rescheduled.
 UPDATE tournament_operations_outbox queued SET cancelled_at=now()
  FROM tournament_matches games WHERE queued.body->>'matchId'=games.id::text AND queued.cancelled_at IS NULL
   AND queued.kind IN('pairing','checkin','window_open')
   AND(games.status<>'ready' OR games.operations_hold IS NOT NULL
    OR queued.body->>'opensAt' IS DISTINCT FROM tournament_match_admission(games.id)->>'opensAt'
    OR tournament_match_admission(games.id)->>'state' IN('held','disputed','deadline_passed','participant_unavailable'));
 UPDATE notifications n SET expires_at=least(coalesce(n.expires_at,now()),now()) FROM tournament_operations_outbox cancelled WHERE cancelled.id=n.id AND cancelled.cancelled_at IS NOT NULL AND(n.expires_at IS NULL OR n.expires_at>now());
 -- Database inbox delivery is exactly once; provider delivery is tracked separately.
 FOR notice IN SELECT * FROM tournament_operations_outbox WHERE delivered_at IS NULL AND cancelled_at IS NULL AND due_at<=now()
  ORDER BY due_at,id LIMIT greatest(1,least(p_limit,200)) FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   INSERT INTO notifications(id,user_id,type,title,body,data,action_url)
   VALUES(notice.id,notice.user_id,'admin_message',
    CASE notice.kind WHEN 'pairing' THEN 'Tournament match scheduled' WHEN 'window_open' THEN 'Tournament playing window open' WHEN 'checkin' THEN 'Tournament check-in' WHEN 'replay' THEN 'Tournament replay scheduled' WHEN 'publication' THEN 'Tournament results'
     WHEN 'outage' THEN 'Tournament temporarily held' WHEN 'cancel' THEN 'Tournament cancelled' ELSE 'Tournament update' END,
    coalesce(notice.body->>'message',notice.body->>'reason','Open your tournament for the latest schedule and details.'),
    notice.body||jsonb_build_object('operationsKind',notice.kind),'/tournament/'||notice.tournament_id::text||'?tab=schedule') ON CONFLICT(id) DO NOTHING;
   UPDATE notifications SET expires_at=(notice.body->>'closesAt')::timestamptz WHERE id=notice.id AND notice.kind IN('pairing','checkin','window_open');
   UPDATE tournament_operations_outbox SET delivered_at=now(),attempts=attempts+1,last_error=NULL WHERE id=notice.id;
   delivered=delivered+1;
  EXCEPTION WHEN others THEN
   GET STACKED DIAGNOSTICS err=MESSAGE_TEXT;
   UPDATE tournament_operations_outbox SET attempts=attempts+1,last_error=left(err,500),due_at=now()+interval '1 minute' WHERE id=notice.id;
  END;
 END LOOP;
 RETURN jsonb_build_object('heldEvents',held,'adjudications',rulings,'newCases',cases,'reminders',reminder,'delivered',delivered);
END $$;

CREATE OR REPLACE FUNCTION tournament_replay_impact(p_event uuid,p_match uuid,p_scope text,p_start timestamptz DEFAULT NULL,p_end timestamptz DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; affected uuid[]; body jsonb; allowed boolean=true; issue text; calendar jsonb; e tournaments%ROWTYPE; available integer; required integer; category_size integer; used integer; cost integer; content jsonb;
BEGIN
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=p_match AND tournament_id=p_event;
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=p_event AND enabled;
 IF p_scope NOT IN('recover','last_game','series','cascade') THEN RAISE EXCEPTION 'Unknown replay scope'; END IF;
 WITH RECURSIVE descendants(id) AS (SELECT p_match UNION SELECT d.target_id FROM tournament_match_dependencies d JOIN descendants a ON a.id=d.source_id)
 SELECT array_agg(id ORDER BY id) INTO affected FROM descendants;
 IF p_scope='recover' THEN
  affected=ARRAY[p_match];
  IF m.status NOT IN('in_progress','ready','tiebreak_pending') THEN allowed=false; issue='Only an unfinished attempt can be recovered'; END IF;
 ELSIF p_scope='last_game' AND NOT EXISTS(SELECT 1 FROM tournament_game_attempts a WHERE a.match_id=p_match AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id)) THEN
  allowed=false; issue='No immutable accepted game is available to replay';
 END IF;
 IF p_scope IN('last_game','series') AND EXISTS(SELECT 1 FROM tournament_matches WHERE id=ANY(affected) AND id<>p_match AND (status='in_progress' OR series_game_count>0)) THEN
  allowed=false; issue='A later match has started; choose the downstream correction scope';
 END IF;
 IF m.player1_participant_id IS NULL OR m.player2_participant_id IS NULL THEN allowed=false;issue='A replay requires both assigned participants'; END IF;
 IF EXISTS(SELECT 1 FROM tournaments WHERE id=p_event AND status NOT IN('in_progress','paused','completed')) THEN allowed=false;issue='Tournament is not running or completed'; END IF;
 SELECT * INTO e FROM tournaments WHERE id=p_event;
 IF e.status='completed' AND(e.finalization_completed_at IS NULL OR o.publication_version=0) THEN
  allowed=false;issue='Original reward settlement and publication must finish before replaying; retry finalization first.';
 END IF;
 SELECT count(*) INTO used FROM tournament_attempt_supersessions s JOIN tournament_game_attempts a ON a.id=s.attempt_id WHERE a.match_id=p_match;
 SELECT used+count(*) INTO used FROM tournament_operation_receipts WHERE tournament_id=p_event AND action='replay' AND before_data->>'matchId'=p_match::text AND before_data->>'scope'='recover';
 cost=CASE WHEN p_scope IN('recover','last_game') THEN 1 ELSE greatest(1,(SELECT count(*)::integer FROM tournament_game_attempts a WHERE a.match_id=p_match AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id))) END;
 IF EXISTS(SELECT 1 FROM tournament_participants WHERE id IN(m.player1_participant_id,m.player2_participant_id) AND status IN('disqualified','forfeited')) THEN
  allowed=false;issue='A removed participant cannot replay; their departure remains in force';
 END IF;
 required=(e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END)*CASE WHEN p_scope IN('series','cascade') THEN m.best_of ELSE greatest(1,m.best_of-m.series_wins_player1-m.series_wins_player2+CASE WHEN p_scope='last_game' THEN 1 ELSE 0 END) END;
 IF e.content_frozen_at IS NOT NULL THEN
  SELECT count(DISTINCT question_selection_key(q.content)) INTO available FROM tournament_question_snapshots q
   WHERE q.tournament_id=p_event AND NOT EXISTS(SELECT 1 FROM tournament_question_exposures x JOIN tournament_participants p ON p.user_id=x.user_id AND p.tournament_id=x.tournament_id
    WHERE x.tournament_id=p_event AND p.id IN(m.player1_participant_id,m.player2_participant_id) AND x.selection_key=question_selection_key(q.content));
  SELECT coalesce(max(n),0) INTO category_size FROM(SELECT count(DISTINCT question_selection_key(q.content)) n FROM tournament_question_snapshots q
   WHERE q.tournament_id=p_event AND NOT EXISTS(SELECT 1 FROM tournament_question_exposures x JOIN tournament_participants p ON p.user_id=x.user_id AND p.tournament_id=x.tournament_id
    WHERE x.tournament_id=p_event AND p.id IN(m.player1_participant_id,m.player2_participant_id) AND x.selection_key=question_selection_key(q.content)) GROUP BY q.category) sizes;
  IF available<required OR category_size<e.question_count+(CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END) THEN allowed=false;issue='The frozen question bank cannot cover fresh games for both players. Review content availability before replaying.'; END IF;
 END IF;
 IF p_start IS NOT NULL OR p_end IS NOT NULL THEN
  calendar=tournament_operations_replay_calendar(p_event,p_match,affected,p_start,p_end);
 END IF;
 content=jsonb_build_object('freshQuestions',available,'requiredQuestions',required,'frozen',e.content_frozen_at IS NOT NULL);
 body=jsonb_build_object('tournamentId',p_event,'matchId',p_match,'scope',p_scope,'revision',o.revision,'allowed',allowed,'issue',issue,
  'publicationVersion',o.publication_version,'schedule',calendar,'content',content,
  'replayReserve',jsonb_build_object('reserved',(o.policy->>'replayBudget')::integer,'used',used,'requested',cost,'exceeded',used+cost>(o.policy->>'replayBudget')::integer),
  'matches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'revision',operations_revision,'status',status,'roundNumber',round_number,'bracketType',bracket_type,
   'matchNumber',match_number,'runtimeId',nakama_match_id,'ordinal',series_game_count,'generation',attempt_generation,
   'player1ParticipantId',player1_participant_id,'player2ParticipantId',player2_participant_id,'wins1',series_wins_player1,'wins2',series_wins_player2) ORDER BY bracket_type,round_number,match_number) FROM tournament_matches WHERE id=ANY(affected)),'[]'),
  'participants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'score',total_score,'played',matches_played,'won',matches_won,'placement',final_placement) ORDER BY id) FROM tournament_participants WHERE tournament_id=p_event),'[]'),
  'attempts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'matchId',a.match_id,'ordinal',a.ordinal) ORDER BY a.match_id,a.ordinal) FROM tournament_game_attempts a WHERE a.match_id=ANY(affected) AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id)),'[]'),
  'rewardClaims',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM tournament_reward_claims c WHERE c.tournament_id=p_event),'[]'));
 RETURN body||jsonb_build_object('impactHash',encode(digest(body::text,'sha256'),'hex'));
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_prepare_publication(p_event uuid,p_winner uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE o tournament_operations%ROWTYPE; waiting boolean; deadline timestamptz; recorded_winner uuid;
BEGIN
 PERFORM 1 FROM tournaments WHERE id=p_event FOR UPDATE;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=p_event FOR UPDATE;
 IF NOT FOUND OR NOT o.enabled THEN RETURN true; END IF;
 -- A worker may have selected the old winner before another transaction reopened play.
 IF EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=p_event AND(status IN('ready','in_progress','tiebreak_pending') OR(status='pending' AND(player1_participant_id IS NOT NULL OR player2_participant_id IS NOT NULL)))) THEN RETURN false; END IF;
 SELECT winner_participant_id INTO recorded_winner FROM tournament_matches WHERE tournament_id=p_event AND status IN('completed','forfeit') AND winner_participant_id IS NOT NULL
  ORDER BY (bracket_type='grand_final') DESC,round_number DESC,match_number DESC LIMIT 1;
 IF p_winner IS DISTINCT FROM recorded_winner THEN RETURN false; END IF;
 IF o.publication_state='published' THEN RETURN true; END IF;
 SELECT max(appeal_until) INTO deadline FROM tournament_matches WHERE tournament_id=p_event;
 IF o.publication_state IN('playing','correcting') OR o.provisional_winner IS DISTINCT FROM p_winner THEN
  UPDATE tournament_operations SET publication_state='provisional',provisional_winner=p_winner,
   publication_due_at=greatest(now(),deadline),revision=revision+1 WHERE tournament_id=p_event;
 END IF;
 waiting=o.held_reason IS NOT NULL OR o.outage_at IS NOT NULL OR deadline>now()
  OR EXISTS(SELECT 1 FROM tournament_cases WHERE tournament_id=p_event AND status='open');
 IF waiting OR(o.policy->>'publication'='manual' AND NOT o.publication_authorized) THEN RETURN false; END IF;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION tournament_match_admission(p_match uuid,p_user uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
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

CREATE OR REPLACE FUNCTION tournament_operations_match_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o tournament_operations%ROWTYPE; gate jsonb; uid uuid; source uuid; slot integer; pid uuid; w tournament_round_windows%ROWTYPE; rest_until timestamptz; appeal_end timestamptz;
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
  SELECT max(completed_at)+make_interval(mins=>(o.policy->>'restMinutes')::integer) INTO rest_until FROM tournament_matches WHERE tournament_id=NEW.tournament_id AND id<>NEW.id AND status IN('completed','forfeit') AND(NEW.player1_participant_id IN(player1_participant_id,player2_participant_id) OR NEW.player2_participant_id IN(player1_participant_id,player2_participant_id));
  SELECT max(a.appeal_until) INTO appeal_end FROM tournament_matches a WHERE a.id IN(SELECT id FROM tournament_operations_upstream(NEW.id));
  NEW.ready_at=greatest(coalesce(NEW.ready_at,now()),coalesce(NEW.window_opens_at,w.opens_at),rest_until,appeal_end);
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION tournament_operations_departure(p_event uuid,p_participant uuid,p_status text,p_actor uuid,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; p tournament_participants%ROWTYPE; m tournament_matches%ROWTYPE;
 opponent uuid; opponent_status text; result jsonb; req jsonb; op uuid; runtimes jsonb;
BEGIN
 SELECT * INTO STRICT e FROM tournaments WHERE id=p_event FOR UPDATE;
 PERFORM 1 FROM tournament_operations WHERE tournament_id=p_event AND enabled FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Tournament operations unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=p_event AND publication_state IN('provisional','published')) THEN RAISE EXCEPTION 'Play has finished; review and reopen the deciding series before changing participation'; END IF;
 SELECT * INTO STRICT p FROM tournament_participants WHERE id=p_participant AND tournament_id=p_event FOR UPDATE;
 IF p_status IS NULL OR p_status NOT IN('forfeited','disqualified') OR length(btrim(p_reason)) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Choose a departure decision and provide its reason'; END IF;
 IF e.status NOT IN('in_progress','paused') OR p.status IN('eliminated','winner','forfeited','disqualified') THEN RAISE EXCEPTION 'Only an active participant may leave a running event'; END IF;
 SELECT coalesce(jsonb_agg(nakama_match_id),'[]') INTO runtimes FROM tournament_matches
 WHERE tournament_id=p_event AND p.id IN(player1_participant_id,player2_participant_id) AND status='in_progress' AND nakama_match_id IS NOT NULL;
 UPDATE tournament_participants SET status=p_status,eliminated_at=now() WHERE id=p.id;
 FOR m IN SELECT * FROM tournament_matches WHERE tournament_id=p_event AND p.id IN(player1_participant_id,player2_participant_id)
   AND status IN('pending','ready','in_progress','tiebreak_pending') ORDER BY id FOR UPDATE LOOP
  opponent=CASE WHEN m.player1_participant_id=p.id THEN m.player2_participant_id ELSE m.player1_participant_id END;
  SELECT status INTO opponent_status FROM tournament_participants WHERE id=opponent;
  -- Fence any active game before deciding the unfinished series.
  UPDATE tournament_matches SET status=CASE WHEN player1_participant_id IS NOT NULL AND player2_participant_id IS NOT NULL THEN 'ready' ELSE 'pending' END,
    nakama_match_id=NULL,started_at=NULL,ready_player1=false,ready_player2=false,attempt_generation=attempt_generation+1 WHERE id=m.id;
  IF opponent IS NOT NULL AND opponent_status NOT IN('disqualified','forfeited','eliminated') THEN
   op=gen_random_uuid();
   req=jsonb_build_object('tournamentId',p_event,'operationId',op,'expectedRevision',(SELECT revision FROM tournament_operations WHERE tournament_id=p_event),
    'reason',p_reason,'data',jsonb_build_object('matchId',m.id,'winnerSlot',CASE WHEN opponent=m.player1_participant_id THEN 1 ELSE 2 END));
   result=tournament_operations_adjudicate(p_actor,NULL,true,req,encode(digest(req::text,'sha256'),'hex'));
   UPDATE tournament_matches SET forfeit_reason=p_status||': '||p_reason WHERE id=m.id;
  ELSIF opponent IS NOT NULL THEN
   INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description)
   VALUES(p_event,m.id,'00000000-0000-0000-0000-000000000000','attendance','Both assigned participants are unavailable. A referee must review the branch before it can advance.') ON CONFLICT DO NOTHING;
  END IF;
 END LOOP;
 PERFORM tournament_operations_notice(p_event,'departure:'||p.id::text||':'||p_status,'participant',jsonb_build_object('reason',p_reason,'participantId',p.id,'status',p_status));
 RETURN jsonb_build_object('runtimeIds',runtimes);
END $$;
