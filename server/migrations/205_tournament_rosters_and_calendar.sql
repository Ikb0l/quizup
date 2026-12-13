CREATE OR REPLACE FUNCTION tournament_operations_apply_calendar(p_event uuid,p_plan jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE w jsonb;
BEGIN
 IF jsonb_typeof(p_plan->'windows') IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_plan->'windows')=0 THEN
   RAISE EXCEPTION 'A complete tournament calendar is required';
 END IF;
 -- Keep IDs, revisions and holds for surviving windows. Only a draft draw
 -- can lose rounds when the organizer changes format or capacity.
 IF EXISTS(SELECT 1 FROM tournaments WHERE id=p_event AND status IN ('upcoming','registration'))
    AND NOT EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=p_event) THEN
   DELETE FROM tournament_round_windows old WHERE old.tournament_id=p_event
     AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_plan->'windows') AS plan(item)
       WHERE (old.bracket_type,old.round_number,old.final_number)=
             (item->>'bracketType',(item->>'roundNumber')::integer,(item->>'finalNumber')::integer));
 END IF;
 FOR w IN SELECT value FROM jsonb_array_elements(p_plan->'windows') LOOP
  INSERT INTO tournament_round_windows(tournament_id,bracket_type,round_number,final_number,wave,opens_at,closes_at,checkin_at)
  VALUES(p_event,w->>'bracketType',(w->>'roundNumber')::integer,(w->>'finalNumber')::integer,(w->>'wave')::integer,
   (w->>'opensAt')::timestamptz,(w->>'closesAt')::timestamptz,(w->>'checkinAt')::timestamptz)
  ON CONFLICT(tournament_id,bracket_type,round_number,final_number) DO UPDATE SET
   opens_at=excluded.opens_at,closes_at=excluded.closes_at,checkin_at=excluded.checkin_at,wave=excluded.wave,revision=tournament_round_windows.revision+1;
 END LOOP;
END $$;

-- Use the same display order as the profile. A generated login identifier
-- is not a display handle. NULL is reserved for unassigned bracket seats.
CREATE FUNCTION tournament_player_name(p_player uuid) RETURNS text
LANGUAGE sql STABLE STRICT AS $$
 SELECT coalesce(nullif(trim(profile.value->>'displayName'),''),
                 nullif(trim(u.display_name),''),
                 nullif(trim(concat_ws(' ',provider.value->>'firstName',provider.value->>'lastName')),''),
                 nullif(trim(provider.value->>'username'),''),
                 CASE WHEN u.username !~ '_[0-9]{5,20}$' THEN nullif(trim(u.username),'') END,
                 'Player')
 FROM users u
 LEFT JOIN storage profile ON profile.user_id=u.id AND profile.collection='player_data' AND profile.key='profile_overrides'
 LEFT JOIN storage provider ON provider.user_id=u.id AND provider.collection='player_data' AND provider.key='telegram'
 WHERE u.id=p_player
$$;

-- An assigned participant may be a bot with no user account.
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
   'player1Id',p1.user_id,'player2Id',p2.user_id,
   'player1ParticipantId',p1.id,'player1Name',CASE WHEN p1.is_bot THEN coalesce(bot1.display_name,'Bot')
     ELSE tournament_player_name(p1.user_id) END,
   'player2ParticipantId',p2.id,'player2Name',CASE WHEN p2.is_bot THEN coalesce(bot2.display_name,'Bot')
     ELSE tournament_player_name(p2.user_id) END,'admission',tournament_match_admission(m.id,CASE WHEN p_admin THEN NULL ELSE p_user END),
   'appealUntil',m.appeal_until,'bestOf',m.best_of,'wins1',m.series_wins_player1,'wins2',m.series_wins_player2) ORDER BY m.bracket_type,m.round_number,m.match_number)
   FROM tournament_matches m LEFT JOIN tournament_participants p1 ON p1.id=m.player1_participant_id LEFT JOIN tournament_bot_profiles bot1 ON bot1.id=p1.bot_profile_id
   LEFT JOIN tournament_participants p2 ON p2.id=m.player2_participant_id LEFT JOIN tournament_bot_profiles bot2 ON bot2.id=p2.bot_profile_id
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
   'availabilityResponses',coalesce((SELECT jsonb_agg(jsonb_build_object('userId',a.user_id,'name',tournament_player_name(u.id),'windows',a.windows,'updatedAt',a.updated_at)) FROM tournament_availability a JOIN users u ON u.id=a.user_id WHERE a.tournament_id=p_event),'[]'),
   'waitlist',coalesce((SELECT jsonb_agg(jsonb_build_object('userId',w.user_id,'position',w.position,'status',w.status,'name',tournament_player_name(u.id)) ORDER BY w.position) FROM tournament_waitlist w JOIN users u ON u.id=w.user_id WHERE w.tournament_id=p_event),'[]'));
 END IF;
 RETURN result;
END $$;
