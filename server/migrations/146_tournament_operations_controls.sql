CREATE FUNCTION tournament_operations_notice(p_event uuid,p_key text,p_kind text,p_body jsonb,p_match uuid DEFAULT NULL,p_due timestamptz DEFAULT now()) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
 INSERT INTO tournament_operations_outbox(tournament_id,user_id,dedupe_key,kind,body,due_at)
 SELECT p_event,p.user_id,p_key,p_kind,p_body||jsonb_build_object('tournamentId',p_event,'matchId',p_match),p_due
 FROM tournament_participants p WHERE p.tournament_id=p_event AND NOT coalesce(p.is_bot,false)
 AND (p_kind NOT IN('checkin','window_open','pairing') OR p.status IN('active','registered','checked_in'))
 AND (p_body->>'windowId' IS NULL OR p.id IN(SELECT unnest(ARRAY[m.player1_participant_id,m.player2_participant_id]) FROM tournament_matches m JOIN tournament_round_windows w ON w.id=(p_body->>'windowId')::uuid AND w.tournament_id=m.tournament_id AND w.bracket_type=m.bracket_type AND w.round_number=m.round_number AND(w.final_number=0 OR m.match_number=w.final_number)))
 AND (p_match IS NULL OR p.id IN(SELECT player1_participant_id FROM tournament_matches WHERE id=p_match UNION ALL SELECT player2_participant_id FROM tournament_matches WHERE id=p_match))
 ON CONFLICT DO NOTHING; GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $$;

CREATE FUNCTION tournament_operations_detail(p_event uuid,p_user uuid DEFAULT NULL,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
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
   'player2Name',coalesce(u2.display_name,u2.username),'admission',tournament_match_admission(m.id,p_user),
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

CREATE FUNCTION tournament_operations_authorize(p_event uuid,p_actor uuid,p_telegram bigint,p_super boolean,p_action text) RETURNS void LANGUAGE plpgsql STABLE AS $$
DECLARE required_role text;
BEGIN
 IF p_super THEN RETURN; END IF;
 required_role=CASE WHEN p_action IN('configure','reschedule_match','reschedule_round','hold_round','release_round','announce','template','recover_outage') THEN 'scheduler'
  WHEN p_action IN('replay','adjudicate','participant','publish','resolve_reward','archive','unarchive','cancel') THEN 'results_manager' ELSE 'referee' END;
 IF p_action='staff' THEN RAISE EXCEPTION 'Only a super admin may assign event staff'; END IF;
 IF p_action='configure' AND EXISTS(SELECT 1 FROM tournaments WHERE id=p_event AND created_by=p_actor AND status IN('upcoming','registration')) THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM tournament_staff s JOIN admin_users a ON a.id=s.admin_id WHERE s.tournament_id=p_event AND a.telegram_id=p_telegram AND a.is_active AND s.role=required_role) THEN
  RAISE EXCEPTION 'Event role required: %',required_role;
 END IF;
END $$;

CREATE FUNCTION tournament_operations_apply_calendar(p_event uuid,p_plan jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE w jsonb;
BEGIN
 FOR w IN SELECT value FROM jsonb_array_elements(p_plan->'windows') LOOP
  INSERT INTO tournament_round_windows(tournament_id,bracket_type,round_number,final_number,wave,opens_at,closes_at,checkin_at)
  VALUES(p_event,w->>'bracketType',(w->>'roundNumber')::integer,(w->>'finalNumber')::integer,(w->>'wave')::integer,
   (w->>'opensAt')::timestamptz,(w->>'closesAt')::timestamptz,(w->>'checkinAt')::timestamptz)
  ON CONFLICT(tournament_id,bracket_type,round_number,final_number) DO UPDATE SET
   opens_at=excluded.opens_at,closes_at=excluded.closes_at,checkin_at=excluded.checkin_at,wave=excluded.wave,revision=tournament_round_windows.revision+1;
 END LOOP;
END $$;

CREATE FUNCTION tournament_operations_mutate(p_actor uuid,p_telegram bigint,p_super boolean,p_request jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; o tournament_operations%ROWTYPE; m tournament_matches%ROWTYPE; w tournament_round_windows%ROWTYPE;
 receipt tournament_operation_receipts%ROWTYPE; op uuid=(p_request->>'operationId')::uuid; event uuid=(p_request->>'tournamentId')::uuid;
 action text=p_request->>'action'; reason text=btrim(p_request->>'reason'); d jsonb=coalesce(p_request->'data','{}'); plan jsonb; before_data jsonb; response jsonb;
 starts timestamptz; ends timestamptz; shift interval; extras jsonb='{}'; case_row tournament_cases%ROWTYPE; target uuid;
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
   ELSE
    IF m.status='in_progress' THEN RAISE EXCEPTION 'Recover the running attempt before rescheduling'; END IF;
    starts=(d->>'opensAt')::timestamptz; ends=(d->>'closesAt')::timestamptz;
    PERFORM tournament_operations_validate_window(event,starts,ends);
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
   ELSE
    IF EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=event AND bracket_type=w.bracket_type AND round_number=w.round_number AND(w.final_number=0 OR match_number=w.final_number) AND status='in_progress') THEN RAISE EXCEPTION 'A game is running in this round; reschedule individual unfinished matches'; END IF;
    starts=(d->>'opensAt')::timestamptz; ends=(d->>'closesAt')::timestamptz;
    PERFORM tournament_operations_validate_window(event,starts,ends);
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
   IF d->>'role' NOT IN('referee','scheduler','results_manager') OR NOT EXISTS(SELECT 1 FROM admin_users WHERE id=target AND is_active) THEN RAISE EXCEPTION 'Choose an active administrator and role'; END IF;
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

CREATE FUNCTION tournament_operations_player(p_user uuid,p_request jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; o tournament_operations%ROWTYPE; m tournament_matches%ROWTYPE; op uuid=(p_request->>'operationId')::uuid;
 action text=p_request->>'action'; d jsonb=coalesce(p_request->'data','{}'); event uuid=(p_request->>'tournamentId')::uuid;
 receipt tournament_operation_receipts%ROWTYPE; response jsonb; extras jsonb='{}'; target uuid; day date; item jsonb; count_windows integer=0;
BEGIN
 IF p_user IS NULL OR op IS NULL OR event IS NULL THEN RAISE EXCEPTION 'Authentication and operation identity required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tournament_operation:'||op::text,0));
 SELECT * INTO receipt FROM tournament_operation_receipts WHERE operation_id=op;
 IF FOUND THEN IF receipt.actor_id<>p_user OR receipt.request_hash<>p_hash THEN RAISE EXCEPTION 'Operation ID reused'; END IF; RETURN receipt.response; END IF;
 SELECT * INTO STRICT e FROM tournaments WHERE id=event FOR UPDATE;
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=event AND enabled FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=event AND user_id=p_user AND NOT coalesce(is_bot,false)) THEN RAISE EXCEPTION 'Tournament participation required'; END IF;
 IF e.status='cancelled' THEN RAISE EXCEPTION 'Tournament cancelled'; END IF;
 IF action='checkin' THEN
  day=(d->>'date')::date;
  IF day IS NULL OR NOT(EXISTS(SELECT 1 FROM tournament_round_windows WHERE tournament_id=event AND (opens_at AT TIME ZONE (o.policy->>'timezone'))::date=day AND now() BETWEEN checkin_at AND closes_at)
   OR EXISTS(SELECT 1 FROM tournament_matches checkin_match JOIN tournament_participants p ON p.id IN(checkin_match.player1_participant_id,checkin_match.player2_participant_id) WHERE checkin_match.tournament_id=event AND p.user_id=p_user AND (checkin_match.window_opens_at AT TIME ZONE (o.policy->>'timezone'))::date=day AND now() BETWEEN checkin_match.window_opens_at-make_interval(mins=>(o.policy->>'checkinMinutes')::integer) AND checkin_match.window_closes_at)) THEN RAISE EXCEPTION 'Day check-in is not open'; END IF;
  INSERT INTO tournament_day_checkins VALUES(event,p_user,day,now()) ON CONFLICT DO NOTHING;
 ELSIF action='withdraw' THEN
  IF d->>'reason' IS NULL OR length(btrim(d->>'reason')) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Provide your withdrawal reason'; END IF;
  SELECT id INTO STRICT target FROM tournament_participants WHERE tournament_id=event AND user_id=p_user;
  extras=tournament_operations_departure(event,target,'forfeited',p_user,btrim(d->>'reason'));
 ELSIF action='availability' THEN
  IF jsonb_typeof(d->'windows')<>'array' OR jsonb_array_length(d->'windows')>30 THEN RAISE EXCEPTION 'Provide up to 30 availability windows'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(d->'windows') LOOP
   IF (item->>'startsAt')::timestamptz IS NULL OR (item->>'endsAt')::timestamptz IS NULL OR (item->>'endsAt')::timestamptz<=(item->>'startsAt')::timestamptz OR (item->>'endsAt')::timestamptz-(item->>'startsAt')::timestamptz>interval '7 days' THEN RAISE EXCEPTION 'Invalid availability window'; END IF;
  END LOOP;
  INSERT INTO tournament_availability VALUES(event,p_user,d->'windows',now()) ON CONFLICT(tournament_id,user_id) DO UPDATE SET windows=excluded.windows,updated_at=now();
 ELSIF action='open_case' THEN
  SELECT * INTO STRICT m FROM tournament_matches WHERE id=(d->>'matchId')::uuid AND tournament_id=event FOR UPDATE;
  IF NOT EXISTS(SELECT 1 FROM tournament_participants WHERE id IN(m.player1_participant_id,m.player2_participant_id) AND user_id=p_user) THEN RAISE EXCEPTION 'Match participation required'; END IF;
  IF d->>'kind' NOT IN('dispute','technical','reschedule') OR length(btrim(d->>'description')) NOT BETWEEN 5 AND 2000 THEN RAISE EXCEPTION 'Choose a case type and describe the issue'; END IF;
  IF m.status IN('completed','forfeit') AND (m.appeal_until IS NULL OR now()>m.appeal_until) THEN RAISE EXCEPTION 'The published appeal window has closed'; END IF;
  IF o.publication_state='published' THEN RAISE EXCEPTION 'Results have been published'; END IF;
  IF jsonb_typeof(coalesce(d->'evidence','[]'))<>'array' OR jsonb_array_length(coalesce(d->'evidence','[]'))>5 THEN RAISE EXCEPTION 'Use up to five evidence links'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(coalesce(d->'evidence','[]')) LOOP
   IF jsonb_typeof(item)<>'string' OR length(item#>>'{}')>1000 OR (item#>>'{}')!~ '^https://[^[:space:]]+$' THEN RAISE EXCEPTION 'Evidence must be HTTPS links'; END IF;
  END LOOP;
  IF(SELECT count(*) FROM tournament_cases WHERE tournament_id=event AND opened_by=p_user AND created_at>now()-interval '1 hour')>=10 THEN RAISE EXCEPTION 'Too many support requests; add evidence to your existing case'; END IF;
  INSERT INTO tournament_cases(tournament_id,match_id,opened_by,kind,description,evidence) VALUES(event,m.id,p_user,d->>'kind',btrim(d->>'description'),coalesce(d->'evidence','[]')) RETURNING id INTO target;
 ELSIF action='case_note' THEN
  IF length(btrim(d->>'body')) NOT BETWEEN 5 AND 2000 THEN RAISE EXCEPTION 'Add 5–2000 characters'; END IF;
  SELECT id INTO target FROM tournament_cases WHERE id=(d->>'caseId')::uuid AND tournament_id=event AND opened_by=p_user AND status='open';
  IF target IS NULL THEN RAISE EXCEPTION 'Open case unavailable'; END IF;
  IF(SELECT count(*) FROM tournament_case_notes WHERE author_id=p_user AND created_at>now()-interval '1 hour')>=30 THEN RAISE EXCEPTION 'Too many case updates; wait before adding more information'; END IF;
  INSERT INTO tournament_case_notes(case_id,author_id,body) VALUES(target,p_user,btrim(d->>'body'));
 ELSE RAISE EXCEPTION 'Unknown player operations action'; END IF;
 UPDATE tournament_operations SET revision=revision+1,updated_at=now() WHERE tournament_id=event;
 response=jsonb_build_object('success',true,'tournamentId',event,'operationId',op,'caseId',CASE WHEN action='open_case' OR action='case_note' THEN target END)||extras;
 INSERT INTO tournament_operation_receipts VALUES(op,event,p_user,'player_'||action,p_hash,coalesce(d->>'description',d->>'body',d->>'reason',action),'{}',response,now());
 RETURN response;
END $$;
