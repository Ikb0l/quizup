-- Archiving a cancelled season must not restart its monthly series.
CREATE OR REPLACE FUNCTION season_series_tick(p_id uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s season_series%ROWTYPE;w season_workflows%ROWTYPE;child seasons%ROWTYPE;previous seasons%ROWTYPE;
 starts timestamptz;ends timestamptz;r jsonb;f jsonb;body jsonb;response jsonb;review jsonb;key text;new_time timestamptz;
 sid uuid;rev bigint;why text;err text;op uuid;before_doc jsonb;
BEGIN
 SELECT * INTO s FROM season_series WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR s.paused THEN RETURN jsonb_build_object('processed',false);END IF;
 starts=season_calendar_start(s.anchor_start,s.timezone,s.next_index);
 ends=season_calendar_end(s.anchor_start,s.timezone,s.next_index);
 SELECT * INTO previous FROM seasons WHERE id=s.last_season_id;
 IF s.pending_season_id IS NOT NULL THEN
  SELECT * INTO child FROM seasons WHERE id=s.pending_season_id;
  SELECT * INTO w FROM season_workflows WHERE season_id=child.id;
  -- An administrator can explicitly schedule the generated draft after resolving
  -- a blocker. Adopt that published successor exactly once, without rewriting it.
  IF child.cancellation_reason IS NULL AND child.lifecycle IN('scheduled','active','settling','finalized','archived') THEN
   UPDATE season_series SET last_season_id=child.id,pending_season_id=NULL,next_index=next_index+1,
    status='waiting',reason=NULL,revision=revision+1,updated_at=clock_timestamp(),next_attempt_at=clock_timestamp()+interval '1 minute' WHERE id=s.id;
   RETURN jsonb_build_object('processed',true,'adopted',child.id);
  END IF;
  IF child.lifecycle='cancelled' OR child.cancellation_reason IS NOT NULL THEN why='successor_cancelled';
  ELSIF child.revision IS DISTINCT FROM w.generated_revision THEN why='draft_changed';END IF;
 END IF;
 IF why IS NULL AND (previous.lifecycle='cancelled' OR previous.cancellation_reason IS NOT NULL) THEN why='predecessor_cancelled';END IF;
 IF why IS NULL AND starts<=clock_timestamp() THEN why='missed_start';END IF;
 IF why IS NOT NULL THEN
  UPDATE season_series SET status='blocked',reason=why,next_attempt_at=clock_timestamp()+interval '5 minutes',updated_at=clock_timestamp() WHERE id=s.id;
  RETURN jsonb_build_object('processed',true,'reason',why);
 END IF;
 IF starts>clock_timestamp()+interval '7 days' THEN
  UPDATE season_series SET status='waiting',reason=NULL,next_attempt_at=starts-interval '7 days',updated_at=clock_timestamp() WHERE id=s.id;
  RETURN jsonb_build_object('processed',true,'reason','not_due');
 END IF;
 IF s.pending_season_id IS NULL THEN
  r=s.rules_template||jsonb_build_object('startsAtMs',season_ms(starts),'endsAtMs',season_ms(ends),'predecessorId',s.last_season_id,
   'name',jsonb_build_object('en',left(s.rules_template#>>'{name,en}',88)||' · '||to_char(starts AT TIME ZONE s.timezone,'YYYY-MM'),
    'uz',left(s.rules_template#>>'{name,uz}',88)||' · '||to_char(starts AT TIME ZONE s.timezone,'YYYY-MM')));
  f=s.final_template;
  IF f IS NOT NULL THEN
   FOREACH key IN ARRAY ARRAY['eventStartsAtMs','eventEndsAtMs','rsvpDeadlineMs'] LOOP
    IF f->>key IS NOT NULL THEN
     new_time=((ends AT TIME ZONE s.timezone)+((to_timestamp((s.final_template->>key)::bigint/1000.0) AT TIME ZONE s.timezone)
      -(to_timestamp((s.rules_template->>'endsAtMs')::bigint/1000.0) AT TIME ZONE s.timezone))) AT TIME ZONE s.timezone;
     f=jsonb_set(f,ARRAY[key],to_jsonb(season_ms(new_time)));
    END IF;
   END LOOP;
   f=jsonb_set(f,'{title}',jsonb_build_object('en',left(r#>>'{name,en}',93)||' finals','uz',left(r#>>'{name,uz}',93)||' finali'));
  END IF;
  body=jsonb_build_object('expectedRevision',0,'expectedFinalRevision',0,'rules',r,'finalConfig',f,'rewardMode',s.reward_mode,'themeId',s.theme_id,'recurring',false);
  op=gen_random_uuid();response=season_workflow_review(s.created_by,op,body,season_hash(body));
  sid=(response#>>'{detail,season,id}')::uuid;rev=(response#>>'{detail,season,revision}')::bigint;
  UPDATE season_workflows SET series_id=s.id,generated_revision=rev WHERE season_id=sid;
  UPDATE season_series SET pending_season_id=sid,status='preparing',reason=NULL,revision=revision+1,updated_at=clock_timestamp() WHERE id=s.id;
  INSERT INTO season_series_audit(series_id,operation_id,actor_id,action,after_data)
  VALUES(s.id,op,s.created_by,'prepare_successor',jsonb_build_object('seasonId',sid,'index',s.next_index));
 ELSE sid=s.pending_season_id;END IF;
 IF previous.lifecycle NOT IN('finalized','archived') THEN
  UPDATE season_series SET status='waiting',reason='predecessor_unsettled',next_attempt_at=clock_timestamp()+interval '1 minute',updated_at=clock_timestamp() WHERE id=s.id;
  RETURN jsonb_build_object('processed',true,'seasonId',sid,'reason','predecessor_unsettled');
 END IF;
 -- Refresh dependencies without changing the approved template. A manually edited
 -- successor is held above, so background work cannot approve somebody else's edit.
 BEGIN
  SELECT * INTO child FROM seasons WHERE id=sid;
  SELECT * INTO w FROM season_workflows WHERE season_id=sid;
  body=jsonb_build_object('seasonId',sid,'expectedRevision',child.revision,'expectedFinalRevision',w.final_revision,
   'rules',season_rules(sid),'finalConfig',w.final_config,'rewardMode',w.reward_mode,'themeId',w.theme_id,'recurring',false);
  op=gen_random_uuid();response=season_workflow_review(s.created_by,op,body,season_hash(body));
  rev=(response#>>'{detail,season,revision}')::bigint;review=response->'review';
  UPDATE season_workflows SET generated_revision=rev WHERE season_id=sid;
  IF (review#>>'{validation,valid}')::boolean THEN
   op=gen_random_uuid();
   PERFORM season_workflow_publish(s.created_by,op,sid,rev,(review->>'id')::uuid,season_hash(jsonb_build_object('series',s.id,'index',s.next_index,'review',review->>'id')));
   UPDATE season_series SET last_season_id=sid,pending_season_id=NULL,next_index=next_index+1,status='waiting',reason=NULL,
    revision=revision+1,next_attempt_at=clock_timestamp()+interval '1 minute',updated_at=clock_timestamp() WHERE id=s.id;
   INSERT INTO season_series_audit(series_id,operation_id,actor_id,action,after_data)
   VALUES(s.id,op,s.created_by,'schedule_successor',jsonb_build_object('seasonId',sid,'index',s.next_index));
  ELSE
   SELECT string_agg(i->>'code',', ' ORDER BY i->>'code') INTO why FROM jsonb_array_elements(review#>'{validation,issues}') i WHERE i->>'severity'='blocking';
   UPDATE season_series SET status='blocked',reason=why,next_attempt_at=clock_timestamp()+interval '1 minute',updated_at=clock_timestamp() WHERE id=s.id;
  END IF;
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS err=MESSAGE_TEXT;
  UPDATE season_series SET status='blocked',reason=left(err,500),next_attempt_at=clock_timestamp()+interval '1 minute',updated_at=clock_timestamp() WHERE id=s.id;
 END;
 RETURN jsonb_build_object('processed',true,'seasonId',sid);
END $$;

