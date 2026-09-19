-- Every public mutation is one transaction: admission, authorization, changes,
-- immutable versions, notification intent and its retry receipt commit together.
CREATE FUNCTION community_rate(p_user uuid,p_bucket text,p_seconds integer,p_limit integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE starts timestamptz;used integer;
BEGIN
 starts:=to_timestamp(floor(extract(epoch FROM now())/p_seconds)*p_seconds);
 INSERT INTO community_rate_buckets(user_id,bucket,start_at,attempts) VALUES(p_user,p_bucket,starts,1)
 ON CONFLICT(user_id,bucket,start_at) DO UPDATE SET attempts=community_rate_buckets.attempts+1
 WHERE community_rate_buckets.attempts<p_limit RETURNING attempts INTO used;
 IF used IS NULL OR p_limit<1 THEN RAISE EXCEPTION 'COMMUNITY_RATE_LIMIT:%',greatest(1,ceil(extract(epoch FROM starts+p_seconds*interval '1 second'-now())));END IF;
END $$;

CREATE FUNCTION community_enqueue_comment(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c community_content%ROWTYPE;parent community_content%ROWTYPE;recipient uuid;event_kind text;
BEGIN
 SELECT * INTO c FROM community_content WHERE id=p_id AND kind='comment' AND status='published';IF NOT FOUND THEN RETURN;END IF;
 FOR recipient IN SELECT DISTINCT author_id FROM community_content WHERE id IN(c.post_id,c.reply_to_id) AND author_id<>c.author_id LOOP
  event_kind:=CASE WHEN EXISTS(SELECT 1 FROM community_content WHERE id=c.reply_to_id AND author_id=recipient) THEN 'replies' ELSE 'comments' END;
  INSERT INTO community_outbox(event_key,recipient_id,actor_id,content_id,post_id,kind)
   VALUES('comment:'||c.id||':'||recipient,recipient,c.author_id,c.id,c.post_id,event_kind) ON CONFLICT(event_key) DO NOTHING;
 END LOOP;
END $$;

CREATE FUNCTION community_write(p_user uuid,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE op text:=p_request->>'operation';req uuid:=(p_request->>'requestId')::uuid;fingerprint text:=md5(p_request::text);
 saved community_receipts%ROWTYPE;policy community_policy%ROWTYPE;topic community_topics%ROWTYPE;a community_accounts%ROWTYPE;
 c community_content%ROWTYPE;parent community_content%ROWTYPE;reply community_content%ROWTYPE;r community_revisions%ROWTYPE;
 cid uuid:=CASE WHEN op<>'mute_topic' THEN (p_request->>'targetId')::uuid END;pid uuid:=(p_request->>'postId')::uuid;tid uuid;uid uuid;item jsonb;
 result jsonb;trusted boolean;publish boolean;new_revision integer;value boolean;body text;title text;lang text;
 report_reason moderation_report_reasons%ROWTYPE;report_result record;context jsonb;follow_value jsonb;
BEGIN
 IF req IS NULL OR op NOT IN('post_create','post_edit','post_delete','comment_create','comment_edit','comment_delete','reaction','bookmark','hide','mute_author','mute_topic','preferences','report') THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('community_actor:'||p_user::text,0));
 IF NOT community_actor_active(p_user) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
 SELECT * INTO saved FROM community_receipts WHERE actor_id=p_user AND request_id=req;
 IF FOUND THEN IF saved.request_hash<>fingerprint OR saved.operation<>op THEN RAISE EXCEPTION 'COMMUNITY_REQUEST_CONFLICT';END IF;RETURN saved.response;END IF;
 PERFORM community_rate(p_user,'actions_minute',60,180);
 SELECT * INTO policy FROM community_policy FOR SHARE;
 IF NOT policy.enabled THEN RAISE EXCEPTION 'COMMUNITY_DISABLED';END IF;
 IF op IN('post_create','post_edit','comment_create','comment_edit','reaction') THEN
  IF NOT policy.write_enabled THEN RAISE EXCEPTION 'COMMUNITY_READ_ONLY';END IF;
  IF community_is_restricted(p_user) THEN RAISE EXCEPTION 'COMMUNITY_RESTRICTED';END IF;
 END IF;
 INSERT INTO community_accounts(user_id) VALUES(p_user) ON CONFLICT DO NOTHING;
 SELECT * INTO a FROM community_accounts WHERE user_id=p_user;
 trusted:=community_trusted(p_user);
 IF op IN('post_create','post_edit','comment_create','comment_edit') THEN
  IF jsonb_typeof(p_request->'body') IS DISTINCT FROM 'string' OR (p_request?'title' AND jsonb_typeof(p_request->'title')<>'string') THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  body:=btrim(p_request->>'body');title:=btrim(COALESCE(p_request->>'title',''));lang:=COALESCE(p_request->>'language','und');
  IF length(body)<1 OR length(body)>(policy.limits->>CASE WHEN op LIKE 'post_%' THEN 'postLength' ELSE 'commentLength' END)::integer
    OR length(title)>(policy.limits->>'titleLength')::integer OR lang NOT IN('en','uz','und') THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
 END IF;
 IF op IN('reaction','bookmark','hide','mute_author','mute_topic') THEN
  IF op<>'reaction' AND jsonb_typeof(p_request->'value') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  value:=(p_request->>'value')::boolean;
 END IF;
 -- Relationship locks precede content locks, matching the canonical block path.
 IF op='comment_create' THEN
  SELECT * INTO parent FROM community_content WHERE id=pid AND kind='post';
  IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  IF p_request->>'replyToId' IS NOT NULL THEN
   SELECT * INTO reply FROM community_content WHERE id=(p_request->>'replyToId')::uuid AND post_id=pid AND kind='comment';
   IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  END IF;
  FOR uid IN SELECT DISTINCT author_id FROM community_content WHERE id IN(pid,reply.id) AND author_id<>p_user ORDER BY author_id LOOP PERFORM lock_player_relationship(p_user,uid);END LOOP;
  SELECT * INTO parent FROM community_content WHERE id=pid FOR UPDATE;
  IF reply.id IS NOT NULL THEN
   SELECT * INTO reply FROM community_content WHERE id=reply.id FOR UPDATE;
   IF NOT community_comment_visible(p_user,reply.id) OR reply.status<>'published' THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  END IF;
  IF NOT community_can_interact(p_user,pid) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  tid:=parent.topic_id;
 ELSIF op IN('post_edit','post_delete','comment_edit','comment_delete','reaction','bookmark','hide','report') THEN
  SELECT * INTO c FROM community_content WHERE id=cid;
  IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  pid:=COALESCE(c.post_id,c.id);
  FOR uid IN SELECT DISTINCT author_id FROM community_content WHERE id IN(pid,cid) AND author_id<>p_user ORDER BY author_id LOOP PERFORM lock_player_relationship(p_user,uid);END LOOP;
  PERFORM 1 FROM community_content WHERE id=pid FOR UPDATE;
  SELECT * INTO c FROM community_content WHERE id=cid FOR UPDATE;
  IF op LIKE 'post_%' AND c.kind<>'post' OR op LIKE 'comment_%' AND c.kind<>'comment'
    OR op IN('bookmark','hide') AND c.kind<>'post' OR op IN('reaction','report') AND p_request->>'targetType' IS DISTINCT FROM c.kind THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  IF op IN('post_edit','post_delete','comment_edit','comment_delete') THEN
   IF c.author_id IS DISTINCT FROM p_user OR c.status='deleted' THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
   IF (p_request->>'expectedRevision')::integer IS DISTINCT FROM c.revision THEN RAISE EXCEPTION 'COMMUNITY_STALE';END IF;
  ELSIF NOT(CASE WHEN c.kind='post' THEN community_post_visible(p_user,c.id,false) ELSE community_comment_visible(p_user,c.id) AND c.status='published' END)
   AND NOT(op IN('bookmark','hide') AND NOT value) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  tid:=c.topic_id;
 END IF;
 IF op='post_create' THEN tid:=community_topic_id(p_request->>'topicId');END IF;
 IF op IN('post_create','post_edit','comment_create','comment_edit') THEN
  SELECT * INTO topic FROM community_topics WHERE id=tid FOR SHARE;
  IF NOT FOUND OR NOT topic.active OR NOT topic.enabled THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  IF op IN('post_edit','comment_edit') AND(c.status='removed' OR NOT community_can_interact(p_user,pid) AND c.kind='comment') THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  publish:=trusted AND NOT topic.approval_required;
  IF op='post_create' THEN
   PERFORM community_rate(p_user,'posts_10m',600,(policy.limits->>'postsPerTenMinutes')::integer);
   PERFORM community_rate(p_user,'posts_day',86400,(policy.limits->>CASE WHEN trusted THEN 'postsPerDay' ELSE 'untrustedPostsPerDay' END)::integer);
  ELSIF op='comment_create' THEN
   PERFORM community_rate(p_user,'comments_minute',60,(policy.limits->>'commentsPerMinute')::integer);
   PERFORM community_rate(p_user,'comments_day',86400,(policy.limits->>CASE WHEN trusted THEN 'commentsPerDay' ELSE 'untrustedCommentsPerDay' END)::integer);
  ELSE PERFORM community_rate(p_user,'edits_minute',60,6);END IF;
  IF op IN('post_create','comment_create') THEN
   INSERT INTO community_content(kind,topic_id,author_id,post_id,root_id,reply_to_id,status,public_revision,pending_revision,published_at)
   VALUES(CASE WHEN op='post_create' THEN 'post' ELSE 'comment' END,tid,p_user,CASE WHEN op='comment_create' THEN pid END,
    COALESCE(reply.root_id,reply.id),reply.id,CASE WHEN publish THEN 'published' ELSE 'pending' END,CASE WHEN publish THEN 1 END,CASE WHEN NOT publish THEN 1 END,CASE WHEN publish THEN clock_timestamp() END) RETURNING * INTO c;
  ELSE
   UPDATE community_content SET revision=revision+1,status=CASE WHEN publish OR public_revision IS NOT NULL THEN 'published' ELSE 'pending' END,
    public_revision=CASE WHEN publish THEN revision+1 ELSE public_revision END,pending_revision=CASE WHEN NOT publish THEN revision+1 END,
    published_at=CASE WHEN publish THEN COALESCE(published_at,clock_timestamp()) ELSE published_at END,edited_at=clock_timestamp(),updated_at=clock_timestamp(),moderation_reason=''
    WHERE id=cid RETURNING * INTO c;
  END IF;
  INSERT INTO community_revisions(content_id,revision,title,body,language) VALUES(c.id,c.revision,CASE WHEN c.kind='post' THEN title ELSE '' END,body,lang);
  IF op='comment_create' AND publish THEN PERFORM community_enqueue_comment(c.id);END IF;
  result:=jsonb_build_object('success',true,'id',c.id,'revision',c.revision,'status',c.status);
 ELSIF op IN('post_delete','comment_delete') THEN
  UPDATE community_content SET status='deleted',pending_revision=NULL,pinned=false,revision=revision+1,updated_at=clock_timestamp() WHERE id=cid RETURNING * INTO c;
  result:=jsonb_build_object('success',true,'id',cid,'revision',c.revision,'status',c.status);
 ELSIF op='reaction' THEN
  IF NOT community_can_interact(p_user,pid) OR c.status<>'published' THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  IF p_request->>'reaction' IS NOT NULL AND p_request->>'reaction' NOT IN('like','helpful','celebrate') THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  IF (SELECT reaction FROM community_reactions WHERE content_id=cid AND user_id=p_user) IS DISTINCT FROM p_request->>'reaction' THEN
   PERFORM community_rate(p_user,'reactions_minute',60,(policy.limits->>'reactionsPerMinute')::integer);
   IF p_request->>'reaction' IS NULL THEN DELETE FROM community_reactions WHERE content_id=cid AND user_id=p_user;
   ELSE INSERT INTO community_reactions(content_id,user_id,reaction) VALUES(cid,p_user,p_request->>'reaction') ON CONFLICT(content_id,user_id) DO UPDATE SET reaction=EXCLUDED.reaction;END IF;
  END IF;
  result:=jsonb_build_object('success',true,'id',cid);
 ELSIF op IN('bookmark','hide') THEN
  IF op='bookmark' THEN
   IF value THEN INSERT INTO community_bookmarks(user_id,post_id) VALUES(p_user,cid) ON CONFLICT DO NOTHING;
   ELSE DELETE FROM community_bookmarks WHERE user_id=p_user AND post_id=cid;END IF;
  ELSE
   IF value THEN INSERT INTO community_hides(user_id,post_id) VALUES(p_user,cid) ON CONFLICT DO NOTHING;
   ELSE DELETE FROM community_hides WHERE user_id=p_user AND post_id=cid;END IF;
  END IF;result:=jsonb_build_object('success',true);
 ELSIF op='mute_author' THEN
  IF cid IS NULL OR cid=p_user OR NOT EXISTS(SELECT 1 FROM users WHERE id=cid) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  IF value THEN INSERT INTO community_author_mutes(user_id,author_id) VALUES(p_user,cid) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM community_author_mutes WHERE user_id=p_user AND author_id=cid;END IF;
  result:=jsonb_build_object('success',true);
 ELSIF op='mute_topic' THEN
  tid:=community_topic_id(COALESCE(p_request->>'topicId',p_request->>'targetId'));IF tid IS NULL THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  IF value THEN INSERT INTO community_topic_mutes(user_id,topic_id) VALUES(p_user,tid) ON CONFLICT DO NOTHING;
  ELSE DELETE FROM community_topic_mutes WHERE user_id=p_user AND topic_id=tid;END IF;
  result:=jsonb_build_object('success',true);
 ELSIF op='preferences' THEN
  IF (p_request->>'expectedRevision')::integer IS DISTINCT FROM a.revision THEN RAISE EXCEPTION 'COMMUNITY_STALE';END IF;
  FOREACH title IN ARRAY ARRAY['discoverable','onboardingComplete'] LOOP IF p_request?title AND jsonb_typeof(p_request->title)<>'boolean' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;END LOOP;
  IF p_request?'notifications' THEN
   IF jsonb_typeof(p_request->'notifications')<>'object' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   FOR title,item IN SELECT * FROM jsonb_each(p_request->'notifications') LOOP IF title NOT IN('comments','replies','moderation') OR jsonb_typeof(item)<>'boolean' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;END LOOP;
  END IF;
  FOREACH title IN ARRAY ARRAY['publicTopicIds','followTopicIds'] LOOP
   IF p_request?title THEN
    IF jsonb_typeof(p_request->title)<>'array' OR jsonb_array_length(p_request->title)>10 THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
    IF title='publicTopicIds' THEN DELETE FROM community_interests WHERE user_id=p_user;END IF;
    FOR item IN SELECT * FROM jsonb_array_elements(p_request->title) LOOP
     tid:=community_topic_id(item#>>'{}');SELECT * INTO topic FROM community_topics WHERE id=tid AND active AND enabled;
     IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
     IF title='publicTopicIds' THEN INSERT INTO community_interests(user_id,topic_id) VALUES(p_user,tid) ON CONFLICT DO NOTHING;
     ELSE
      follow_value:=jsonb_build_object('topicId',topic.category_key);
      INSERT INTO storage(collection,key,user_id,value,version,read,write,create_time,update_time)
       VALUES('topic_follows',topic.category_key,p_user,follow_value,md5(follow_value::text),1,0,now(),now()) ON CONFLICT(collection,key,user_id) DO NOTHING;
     END IF;
    END LOOP;
   END IF;
  END LOOP;
  UPDATE community_accounts SET revision=revision+1,discoverable=COALESCE((p_request->>'discoverable')::boolean,discoverable),onboarding_complete=COALESCE((p_request->>'onboardingComplete')::boolean,onboarding_complete),notifications=notifications||COALESCE(p_request->'notifications','{}') WHERE user_id=p_user RETURNING revision INTO new_revision;
  result:=jsonb_build_object('success',true,'revision',new_revision);
 ELSIF op='report' THEN
  IF c.author_id=p_user OR c.status<>'published' OR length(COALESCE(p_request->>'note',''))>1000 THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  SELECT * INTO report_reason FROM moderation_report_reasons WHERE kind='community_'||c.kind AND code=p_request->>'reasonCode' AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  SELECT * INTO r FROM community_revisions WHERE content_id=cid AND revision=c.public_revision;
  context:=jsonb_build_object('schemaVersion',1,'reporter',community_author_json(p_user)||jsonb_build_object('username',(SELECT username FROM users WHERE id=p_user)),'target',community_author_json(c.author_id)||jsonb_build_object('username',(SELECT username FROM users WHERE id=c.author_id)),
   'community',jsonb_build_object('postId',pid,'commentId',CASE WHEN c.kind='comment' THEN c.id END,'topicName',(SELECT name FROM community_topics WHERE id=c.topic_id),
    'title',r.title,'body',r.body,'revision',r.revision,'authorId',c.author_id,'authorName',community_author_json(c.author_id)->>'displayName'));
  -- Existing report receipt also enforces the shared ten-report daily ceiling.
  IF NOT EXISTS(SELECT 1 FROM moderation_reports WHERE reporter_id=p_user AND kind='community_'||c.kind AND target_key=cid::text AND status IN('pending','reviewing')) THEN
   PERFORM community_rate(p_user,'reports_day',86400,(policy.limits->>'reportsPerDay')::integer);
  END IF;
  SELECT * INTO report_result FROM submit_report_receipt(p_user,req,'community_'||c.kind,cid::text,c.author_id,report_reason.code,
   jsonb_build_object('en',report_reason.label_en,'uz',report_reason.label_uz),btrim(COALESCE(p_request->>'note','')),context);
  result:=jsonb_build_object('success',true,'reportId',report_result.report_id,'report',report_result.report,'duplicate',report_result.duplicate);
 END IF;
 INSERT INTO community_receipts(actor_id,request_id,operation,request_hash,response) VALUES(p_user,req,op,fingerprint,result);
 RETURN result;
END $$;
