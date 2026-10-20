-- Explain the actual saved topic and bank blockers before publication.
-- No drafts, flags, dates or published rules are changed.
CREATE OR REPLACE FUNCTION season_validation(p_rules jsonb,p_exclude uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE issues jsonb='[]'; manifest jsonb; c record; p record; ctl season_control%ROWTYPE; k text; n integer; problem text; available integer; required integer; overlap record; zone text=p_rules->>'timezone';
BEGIN
 SELECT * INTO ctl FROM season_control WHERE singleton;
 IF p_rules->>'schemaVersion'<>'1' OR p_rules->>'mode'<>'human_ranked' OR p_rules#>>'{scoring,version}'<>'season_fixed_delta_v1'
  OR p_rules->>'tiePolicy'<>'shared_rank_expand' THEN issues=issues||jsonb_build_array(jsonb_build_object('code','unsupported_rules','path','rules','message','These competitive rules are no longer supported. Open Advanced rules and select the supported ranked scoring, match mode and tie policy before reviewing again.','severity','blocking'));END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p_rules->>'timezone') THEN issues=issues||jsonb_build_array(jsonb_build_object('code','timezone','path','timezone','message','Timezone is invalid. Choose a supported timezone in Setup, then review again.','severity','blocking'));zone='UTC';END IF;
 IF (p_rules->>'startsAtMs')::bigint<=season_ms(clock_timestamp()) AND (p_exclude IS NULL OR EXISTS(SELECT 1 FROM seasons WHERE id=p_exclude AND lifecycle IN('draft','scheduled'))) THEN issues=issues||jsonb_build_array(jsonb_build_object('code','past_start','path','startsAtMs','message','The season start has passed. Set Starts to a future date and time, then review and schedule before that time.','severity','blocking'));END IF;
 IF (p_rules->>'endsAtMs')::bigint-(p_rules->>'startsAtMs')::bigint NOT BETWEEN 604800000 AND 7776000000 THEN RAISE EXCEPTION 'SEASON_INVALID_DURATION';END IF;
 FOR overlap IN SELECT s.* FROM seasons s WHERE schema_version=1 AND lifecycle IN('scheduled','active','settling') AND id IS DISTINCT FROM p_exclude
  AND start_date<to_timestamp(((p_rules->>'endsAtMs')::bigint+(p_rules->>'maxMatchDurationMs')::bigint)/1000.0)
  AND coalesce(settles_by,end_date)>to_timestamp((p_rules->>'startsAtMs')::bigint/1000.0) LOOP
  issues=issues||jsonb_build_array(jsonb_build_object('code','schedule_overlap','path','startsAtMs','message',
   format('Schedule overlaps season #%s "%s" (%s), reserved from %s through %s %s, including match settlement. Move this season outside that period, including its own settlement time.',
    overlap.season_number,overlap.name,overlap.lifecycle,to_char(overlap.start_date AT TIME ZONE zone,'YYYY-MM-DD HH24:MI:SS'),
    to_char(coalesce(overlap.settles_by,overlap.end_date) AT TIME ZONE zone,'YYYY-MM-DD HH24:MI:SS'),zone),'severity','blocking'));
 END LOOP;
 IF nullif(p_rules->>'predecessorId','') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM seasons WHERE id=(p_rules->>'predecessorId')::uuid AND schema_version=1
  AND coalesce(settles_by,end_date)<=to_timestamp((p_rules->>'startsAtMs')::bigint/1000.0)) THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','predecessor','path','predecessorId','message','The previous season must finish settling before this season starts. Move Starts after its settlement deadline, or change Previous season in Advanced rules.','severity','blocking'));END IF;
 FOR p IN SELECT value t FROM jsonb_array_elements(p_rules->'topics') LOOP
  SELECT * INTO c FROM categories WHERE id=(p.t->>'id')::uuid;
  problem=NULL;
  IF NOT FOUND THEN problem='is missing';
  ELSIF NOT c.is_active THEN problem='is archived';
  ELSIF tournament_category_private(c.category_key) THEN problem='is a private tournament bank, not a public ranked topic';
  ELSIF NOT public_category_available(c.category_key) THEN problem='has an archived or private parent';
  ELSIF c.category_key<>p.t->>'key' OR c.rating_policy_version<>(p.t->>'revision')::integer THEN problem='has changed since this draft was saved; select it again to use its current settings';
  ELSIF season_topic_policy(c.id)->>'mode'<>(CASE WHEN p_rules->>'scope'='global' THEN 'global' ELSE 'topic' END) THEN problem='uses a different rating scope; select it again';
  ELSE
   SELECT count(*) INTO available FROM public_question_catalogue(ARRAY[c.category_key]);
   required=greatest(3,coalesce(c.min_questions_required,1));
   IF available<required THEN problem=format('has %s public playable questions; at least %s are required',available,required);
   ELSIF coalesce(c.questions_per_match,10)<(p_rules#>>'{qualification,minimumQuestions}')::integer THEN problem='has too few questions per game for season qualification';END IF;
  END IF;
  IF problem IS NOT NULL THEN
   issues=issues||jsonb_build_array(jsonb_build_object('code','topic_unready','path','topics','message',
    format('Season topic "%s" %s. Choose an active public ranked topic for season play.',coalesce(c.name,p.t#>>'{label,en}',p.t->>'key'),problem),'severity','blocking'));
  END IF;
 END LOOP;
 IF jsonb_array_length(p_rules->'topics')=0 THEN issues=issues||jsonb_build_array(jsonb_build_object('code','topics_missing','path','topics','message','Choose an active public ranked topic in Setup. Private tournament banks can only be used for the final.','severity','blocking'));END IF;
 IF NOT ctl.publication_enabled OR NOT ctl.admissions_enabled OR NOT ctl.application_enabled OR NOT ctl.grants_enabled OR NOT ctl.ui_enabled
  OR ctl.worker_heartbeat_at IS NULL OR ctl.worker_heartbeat_at<clock_timestamp()-interval '5 minutes' THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','worker_unready','path','readiness','message',concat_ws(' ',CASE WHEN NOT ctl.publication_enabled OR NOT ctl.admissions_enabled OR NOT ctl.application_enabled OR NOT ctl.grants_enabled OR NOT ctl.ui_enabled THEN 'Season scheduling or processing is paused. Open Check season service and enable the paused services; a super administrator can grant the required permission.' END,CASE WHEN ctl.worker_heartbeat_at IS NULL OR ctl.worker_heartbeat_at<clock_timestamp()-interval '5 minutes' THEN 'The season worker has not reported within 5 minutes. Ask the server administrator to restore it, then check the service and refresh this review.' END),'severity','blocking'));END IF;
 -- Only the opponent threshold matters; stop as soon as enough eligible people exist.
 SELECT count(*) INTO n FROM (SELECT 1 FROM season_eligible_accounts()
  LIMIT (p_rules#>>'{qualification,opponents}')::integer+1) eligible;
 IF n<=(p_rules#>>'{qualification,opponents}')::integer THEN issues=issues||jsonb_build_array(jsonb_build_object('code','small_population','path','qualification.opponents','message',format('Only %s eligible accounts are currently available; each player needs %s different opponents. Invite at least %s more eligible players or lower Distinct opponents in Advanced rules. This warning does not block scheduling.',n,p_rules#>>'{qualification,opponents}',greatest(0,(p_rules#>>'{qualification,opponents}')::integer+1-n)),'severity','warning'));END IF;
 manifest=season_dependency_manifest(p_rules);
 RETURN jsonb_build_object('valid',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(issues) i WHERE i->>'severity'='blocking'),'issues',issues,
 'checkedAtMs',season_ms(clock_timestamp()),'rulesHash',season_hash(p_rules),'dependencyHash',season_hash(manifest),
 'ready',ctl.publication_enabled AND ctl.admissions_enabled AND ctl.application_enabled AND ctl.grants_enabled AND ctl.ui_enabled
  AND ctl.worker_heartbeat_at>clock_timestamp()-interval '5 minutes');
END $$;

CREATE OR REPLACE FUNCTION season_workflow_validation(p_season uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE w season_workflows%ROWTYPE;r jsonb; v jsonb; issues jsonb; f jsonb; err text;
BEGIN
 SELECT * INTO w FROM season_workflows WHERE season_id=p_season;
 r=season_rules(p_season);v=season_validation(r,p_season);issues=v->'issues';f=w.final_config;
 IF w.recurring AND (r->>'endsAtMs')::bigint<>season_ms(season_calendar_end(to_timestamp((r->>'startsAtMs')::bigint/1000.0),r->>'timezone',0)) THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','monthly_dates','path','endsAtMs','severity','blocking','message','Monthly seasons end one local day before the next calendar start. Apply the monthly dates before reviewing.'));
 END IF;
 IF w.recurring AND f IS NOT NULL AND (coalesce(f->>'delivery','in_person')<>'online' OR jsonb_array_length(f->'prizes')>0) THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','recurrence_manual_event','path','recurring','severity','blocking','message','Recurring seasons support online finals without physical prize commitments. Schedule in-person events and physical prizes individually.'));
 END IF;
 IF f IS NOT NULL THEN
  BEGIN
   PERFORM season_championship_validate_config(f);
   IF (r->>'endsAtMs')::bigint>=(f->>'rsvpDeadlineMs')::bigint OR season_ms(clock_timestamp())>=(f->>'rsvpDeadlineMs')::bigint
    OR trim(f#>>'{title,en}')='' OR trim(f#>>'{title,uz}')='' OR trim(f#>>'{rules,en}')='' OR trim(f#>>'{rules,uz}')=''
    OR(coalesce(f->>'delivery','in_person')='in_person' AND(trim(f#>>'{venue,en}')='' OR trim(f#>>'{venue,uz}')='')) THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_READY';END IF;
   IF f->>'delivery'='online' THEN
    IF (f->>'rsvpDeadlineMs')::bigint<(r->>'endsAtMs')::bigint+(r->>'maxMatchDurationMs')::bigint+3600000
     OR (f->>'eventStartsAtMs')::bigint-(f->>'rsvpDeadlineMs')::bigint<60000 THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_SCHEDULE_TOO_SHORT';END IF;
    PERFORM season_online_championship_ready(p_season,f);
   END IF;
  EXCEPTION WHEN raise_exception THEN
   GET STACKED DIAGNOSTICS err=MESSAGE_TEXT;
   issues=issues||jsonb_build_array(jsonb_build_object('code',split_part(err,':',1),'path','finalConfig','severity','blocking','message',
    CASE WHEN err LIKE '%PRIVATE_LEAF%' THEN format('Final question bank "%s" %s. Choose an active tournament-only topic with no child topics.',
      coalesce(f#>>'{online,topicKey}','not selected'),
      CASE WHEN f#>>'{online,topicKey}' IS NULL THEN 'is not selected'
       WHEN NOT EXISTS(SELECT 1 FROM categories WHERE category_key=f#>>'{online,topicKey}') THEN 'does not exist'
       WHEN NOT EXISTS(SELECT 1 FROM categories WHERE category_key=f#>>'{online,topicKey}' AND is_active) THEN 'is archived'
       WHEN NOT tournament_category_private(f#>>'{online,topicKey}') THEN 'is public'
       ELSE 'contains child topics' END)
     WHEN err LIKE '%CONTENT_UNAVAILABLE%' THEN format('Final bank "%s" has %s eligible questions; this final needs at least %s (%s per game plus 15 for overtime). Add fresh private questions or choose another bank.',
      f#>>'{online,topicKey}',
      (SELECT count(*) FROM tournament_eligible_questions(f#>>'{online,topicKey}',(SELECT array_agg(pool_id::uuid) FROM jsonb_array_elements_text(f#>'{online,questionPoolIds}') pool_id))),
      (f#>>'{online,questionCount}')::integer+15,f#>>'{online,questionCount}')
     WHEN err LIKE '%SCHEDULE_TOO_SHORT%' THEN format('Set Invitations close at or after %s %s to allow match settlement and one hour for replies. Set Final starts at least one minute after Invitations close.',
      to_char(to_timestamp(((r->>'endsAtMs')::bigint+(r->>'maxMatchDurationMs')::bigint+3600000)/1000.0) AT TIME ZONE (r->>'timezone'),'YYYY-MM-DD HH24:MI'),r->>'timezone')
     WHEN err='CHAMPIONSHIP_NOT_READY' THEN concat_ws(' ',
      CASE WHEN (r->>'endsAtMs')::bigint>=(f->>'rsvpDeadlineMs')::bigint OR season_ms(clock_timestamp())>=(f->>'rsvpDeadlineMs')::bigint THEN 'Invitations close must be in the future and after the season ends. Edit Invitations close.' END,
      CASE WHEN trim(f#>>'{title,en}')='' OR trim(f#>>'{title,uz}')='' THEN 'Complete the final title in English and Uzbek in the Final workspace.' END,
      CASE WHEN trim(f#>>'{rules,en}')='' OR trim(f#>>'{rules,uz}')='' THEN 'Complete the final rules in English and Uzbek in the Final workspace.' END,
      CASE WHEN coalesce(f->>'delivery','in_person')='in_person' AND(trim(f#>>'{venue,en}')='' OR trim(f#>>'{venue,uz}')='') THEN 'Venue is required. Enter the in-person event location in Setup.' END)
     WHEN err='CHAMPIONSHIP_INVALID_EVENT_END' THEN 'Final ends must be after Final starts. Extend Final ends or leave it empty.'
     WHEN err='CHAMPIONSHIP_SCHEDULE_TIMEZONE_MISMATCH' THEN 'The final and round schedule use different timezones. Choose the season timezone in Setup, then review again.'
     WHEN err='CHAMPIONSHIP_PUBLICATION_POLICY_MISMATCH' THEN 'The final and tournament result publication settings disagree. Select Result publication again in Setup, then review.'
     WHEN err LIKE 'CHAMPIONSHIP_%' THEN format('Final validation failed (%s). Open the Final workspace, correct the invalid settings, save, then return to Setup and review again.',err)
     ELSE err||'. Edit the final schedule in Setup, then review again.' END));
  END;
 END IF;
 RETURN v||jsonb_build_object('issues',issues,'valid',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(issues) i WHERE i->>'severity'='blocking'));
END $$;
