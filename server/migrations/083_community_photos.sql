-- Bounded private JPEG storage. Bytes are fetched separately from feeds and every
-- read rechecks current publication, blocks, policy and account permissions.
CREATE TABLE community_media (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL,fingerprint text NOT NULL,data bytea NOT NULL,
 width integer NOT NULL CHECK(width BETWEEN 32 AND 1280),height integer NOT NULL CHECK(height BETWEEN 32 AND 1280),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(owner_id,request_id),
 CHECK(octet_length(data) BETWEEN 128 AND 196608)
);
CREATE INDEX community_media_owner ON community_media(owner_id,created_at);
CREATE INDEX community_media_created ON community_media(created_at,id);
ALTER TABLE community_revisions ADD COLUMN images jsonb NOT NULL DEFAULT '[]'
 CHECK(jsonb_typeof(images)='array' AND jsonb_array_length(images)<=4);
ALTER TABLE community_revisions DROP CONSTRAINT community_revisions_body_check;
ALTER TABLE community_revisions ADD CONSTRAINT community_revisions_body_check
 CHECK(length(btrim(body))<=4000 AND(length(btrim(body))>0 OR jsonb_array_length(images)>0));
CREATE TABLE community_revision_media (
 content_id uuid NOT NULL,revision integer NOT NULL,image_id uuid NOT NULL REFERENCES community_media(id) ON DELETE CASCADE,
 PRIMARY KEY(content_id,revision,image_id),FOREIGN KEY(content_id,revision) REFERENCES community_revisions(content_id,revision) ON DELETE CASCADE
);
CREATE INDEX community_revision_media_image ON community_revision_media(image_id,content_id,revision);
CREATE FUNCTION community_link_revision_media() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO community_revision_media(content_id,revision,image_id)
 SELECT NEW.content_id,NEW.revision,(image->>'id')::uuid FROM jsonb_array_elements(NEW.images) image;
 RETURN NEW;
END $$;
CREATE TRIGGER community_link_images AFTER INSERT ON community_revisions FOR EACH ROW EXECUTE FUNCTION community_link_revision_media();

CREATE FUNCTION community_normalize_images(p_user uuid,p_images jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE item jsonb;asset community_media%ROWTYPE;result jsonb:='[]';seen uuid[]:='{}';alt text;
BEGIN
 IF jsonb_typeof(p_images) IS DISTINCT FROM 'array' OR jsonb_array_length(p_images)>4 THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
 FOR item IN SELECT * FROM jsonb_array_elements(p_images) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) k WHERE k NOT IN('id','alt'))
   OR(item?'alt' AND jsonb_typeof(item->'alt') IS DISTINCT FROM 'string') THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  alt:=btrim(COALESCE(item->>'alt',''));IF length(alt)>500 THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  SELECT * INTO asset FROM community_media WHERE id=(item->>'id')::uuid AND owner_id=p_user FOR SHARE;
  IF NOT FOUND OR(asset.created_at<now()-interval '24 hours' AND NOT EXISTS(SELECT 1 FROM community_revision_media WHERE image_id=asset.id)) THEN RAISE EXCEPTION 'COMMUNITY_IMAGE_UNAVAILABLE';END IF;
  IF asset.id=ANY(seen) THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  seen:=array_append(seen,asset.id);
  result:=result||jsonb_build_array(jsonb_build_object('id',asset.id,'width',asset.width,'height',asset.height,'alt',alt));
 END LOOP;
 RETURN result;
END $$;

CREATE FUNCTION community_media_upload(p_user uuid,p_request uuid,p_hash text,p_encoded text,p_width integer,p_height integer) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE asset community_media%ROWTYPE;trusted boolean;
BEGIN
 IF p_request IS NULL OR p_hash IS NULL OR length(p_hash)<>64 OR length(p_encoded)>262144 THEN RAISE EXCEPTION 'COMMUNITY_IMAGE_INVALID';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('community_actor:'||p_user::text,0));
 IF NOT community_actor_active(p_user) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
 IF NOT(SELECT enabled FROM community_policy) THEN RAISE EXCEPTION 'COMMUNITY_DISABLED';END IF;
 IF NOT(SELECT write_enabled FROM community_policy) THEN RAISE EXCEPTION 'COMMUNITY_READ_ONLY';END IF;
 IF community_is_restricted(p_user) THEN RAISE EXCEPTION 'COMMUNITY_RESTRICTED';END IF;
 SELECT * INTO asset FROM community_media WHERE owner_id=p_user AND request_id=p_request;
 IF FOUND THEN
  IF asset.fingerprint<>p_hash THEN RAISE EXCEPTION 'COMMUNITY_REQUEST_CONFLICT';END IF;
 ELSE
  trusted:=community_trusted(p_user);
  PERFORM community_rate(p_user,'images_minute',60,12);
  PERFORM community_rate(p_user,'images_day',86400,CASE WHEN trusted THEN 80 ELSE 12 END);
  PERFORM pg_advisory_xact_lock(hashtextextended('community_media_budget',0));
  IF(SELECT count(*) FROM community_media WHERE owner_id=p_user)>=500 OR(SELECT count(*) FROM community_media)>=50000 THEN RAISE EXCEPTION 'COMMUNITY_IMAGE_QUOTA';END IF;
  INSERT INTO community_media(owner_id,request_id,fingerprint,data,width,height)
   VALUES(p_user,p_request,p_hash,decode(p_encoded,'base64'),p_width,p_height) RETURNING * INTO asset;
 END IF;
 RETURN jsonb_build_object('image',jsonb_build_object('id',asset.id,'width',asset.width,'height',asset.height,'alt',''));
END $$;

-- Admin authorization is applied in the separate capability-checked RPC.
CREATE FUNCTION community_media_read(p_user uuid,p_id uuid,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE asset community_media%ROWTYPE;allowed boolean;
BEGIN
 IF NOT community_actor_active(p_user) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
 SELECT * INTO asset FROM community_media WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_IMAGE_UNAVAILABLE';END IF;
 IF p_admin THEN
  allowed:=EXISTS(SELECT 1 FROM community_revision_media WHERE image_id=p_id);
 ELSE
  IF NOT(SELECT enabled FROM community_policy) THEN RAISE EXCEPTION 'COMMUNITY_DISABLED';END IF;
  allowed:=(asset.owner_id=p_user AND(asset.created_at>now()-interval '24 hours' OR EXISTS(SELECT 1 FROM community_revision_media WHERE image_id=p_id)))
   OR EXISTS(SELECT 1 FROM community_revision_media link JOIN community_content c ON c.id=link.content_id
     WHERE link.image_id=p_id AND link.revision=c.public_revision AND c.status='published' AND community_post_visible(p_user,c.id,false));
 END IF;
 IF NOT COALESCE(allowed,false) THEN RAISE EXCEPTION 'COMMUNITY_IMAGE_UNAVAILABLE';END IF;
 RETURN jsonb_build_object('dataUrl','data:image/jpeg;base64,'||replace(encode(asset.data,'base64'),E'\n',''));
END $$;

CREATE FUNCTION community_media_cleanup(p_limit integer DEFAULT 100) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE asset_id uuid;removed integer:=0;
BEGIN
 -- Acquire the asset lock first, then recheck links in a fresh statement snapshot.
 -- A revision committed while the candidate scan ran must never lose its image.
 FOR asset_id IN SELECT m.id FROM community_media m WHERE m.created_at<now()-interval '24 hours'
  AND NOT EXISTS(SELECT 1 FROM community_revision_media WHERE image_id=m.id)
  ORDER BY m.created_at,m.id LIMIT least(500,greatest(1,p_limit)) FOR UPDATE SKIP LOCKED LOOP
  IF NOT EXISTS(SELECT 1 FROM community_revision_media WHERE image_id=asset_id) THEN
   DELETE FROM community_media WHERE id=asset_id;removed:=removed+1;
  END IF;
 END LOOP;
 RETURN removed;
END $$;

CREATE OR REPLACE FUNCTION community_write(p_user uuid,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE op text:=p_request->>'operation';req uuid:=(p_request->>'requestId')::uuid;fingerprint text:=md5(p_request::text);
 saved community_receipts%ROWTYPE;policy community_policy%ROWTYPE;topic community_topics%ROWTYPE;a community_accounts%ROWTYPE;
 c community_content%ROWTYPE;parent community_content%ROWTYPE;reply community_content%ROWTYPE;r community_revisions%ROWTYPE;
 cid uuid:=CASE WHEN op<>'mute_topic' THEN (p_request->>'targetId')::uuid END;pid uuid:=(p_request->>'postId')::uuid;tid uuid;uid uuid;item jsonb;
 images jsonb:='[]';result jsonb;trusted boolean;publish boolean;new_revision integer;value boolean;body text;title text;lang text;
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
  IF op LIKE 'post_%' AND p_request?'images' THEN images:=community_normalize_images(p_user,p_request->'images');
  ELSIF p_request?'images' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  body:=btrim(p_request->>'body');title:=btrim(COALESCE(p_request->>'title',''));lang:=COALESCE(p_request->>'language','und');
  IF (length(body)<1 AND (op NOT LIKE 'post_%' OR jsonb_array_length(images)=0)) OR length(body)>(policy.limits->>CASE WHEN op LIKE 'post_%' THEN 'postLength' ELSE 'commentLength' END)::integer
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
  IF op='post_edit' AND NOT(p_request?'images') THEN SELECT previous_revision.images INTO images FROM community_revisions previous_revision WHERE previous_revision.content_id=c.id ORDER BY previous_revision.revision DESC LIMIT 1;END IF;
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
  INSERT INTO community_revisions(content_id,revision,title,body,language,images) VALUES(c.id,c.revision,CASE WHEN c.kind='post' THEN title ELSE '' END,body,lang,images);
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
    'title',r.title,'body',r.body,'images',r.images,'revision',r.revision,'authorId',c.author_id,'authorName',community_author_json(c.author_id)->>'displayName'));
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

CREATE OR REPLACE FUNCTION community_content_json(p_viewer uuid,p_content community_content,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r community_revisions%ROWTYPE;pending community_revisions%ROWTYPE;result jsonb;visible boolean;owner boolean;counts jsonb;my_reaction text;editable boolean;topic community_topics%ROWTYPE;
BEGIN
 owner:=p_content.author_id=p_viewer;
 visible:=p_admin OR CASE WHEN p_content.kind='post' THEN community_post_visible(p_viewer,p_content.id) ELSE community_comment_visible(p_viewer,p_content.id) END;
 SELECT * INTO topic FROM community_topics WHERE id=p_content.topic_id;
 SELECT * INTO r FROM community_revisions WHERE content_id=p_content.id ORDER BY (revision=CASE WHEN p_admin THEN COALESCE(p_content.pending_revision,p_content.public_revision,p_content.revision) WHEN p_content.status='published' THEN p_content.public_revision ELSE p_content.revision END) DESC,revision DESC LIMIT 1;
 IF (owner OR p_admin) AND p_content.pending_revision IS NOT NULL THEN SELECT * INTO pending FROM community_revisions WHERE content_id=p_content.id AND revision=p_content.pending_revision; END IF;
 SELECT jsonb_build_object('like',count(*) FILTER(WHERE reaction='like'),'helpful',count(*) FILTER(WHERE reaction='helpful'),'celebrate',count(*) FILTER(WHERE reaction='celebrate')) INTO counts FROM community_reactions WHERE content_id=p_content.id AND (p_admin OR community_author_visible(p_viewer,user_id));
 SELECT reaction INTO my_reaction FROM community_reactions WHERE content_id=p_content.id AND user_id=p_viewer;
 editable:=owner AND (p_content.kind='post' OR community_can_interact(p_viewer,p_content.post_id)) AND p_content.status NOT IN('removed','deleted') AND NOT community_is_restricted(p_viewer) AND topic.enabled AND topic.active AND (SELECT enabled AND write_enabled FROM community_policy);
 result:=jsonb_build_object('id',p_content.id,'authorId',CASE WHEN visible THEN p_content.author_id ELSE NULL END,'author',CASE WHEN visible THEN community_author_json(p_content.author_id) ELSE NULL END,
 'images',CASE WHEN visible THEN COALESCE(r.images,'[]') ELSE '[]'::jsonb END,'body',CASE WHEN visible THEN COALESCE(r.body,'') ELSE '' END,'status',CASE WHEN visible THEN p_content.status ELSE 'deleted' END,'revision',p_content.revision,
 'createdAt',p_content.created_at,'editedAt',p_content.edited_at,'reactionCounts',CASE WHEN visible THEN counts ELSE '{"like":0,"helpful":0,"celebrate":0}'::jsonb END,'myReaction',CASE WHEN visible THEN my_reaction ELSE NULL END,
 'canEdit',COALESCE(editable,false),'canDelete',COALESCE(owner AND p_content.status<>'deleted',false),'canInteract',visible AND p_content.status='published' AND community_can_interact(p_viewer,COALESCE(p_content.post_id,p_content.id)),
 'pendingRevision',CASE WHEN pending.content_id IS NOT NULL THEN jsonb_build_object('title',pending.title,'body',pending.body,'language',pending.language,'images',pending.images) ELSE NULL END,
 'moderationReason',CASE WHEN owner OR p_admin THEN p_content.moderation_reason ELSE NULL END);
 IF p_content.kind='post' THEN
  result:=result||jsonb_build_object('topicId',topic.id,'topicName',topic.name,'title',COALESCE(r.title,''),'language',COALESCE(r.language,'und'),'publishedAt',p_content.published_at,'pinned',p_content.pinned,'locked',p_content.locked,
   'commentCount',(SELECT count(*) FROM community_content ch WHERE ch.post_id=p_content.id AND community_comment_visible(p_viewer,ch.id)),
   'bookmarked',EXISTS(SELECT 1 FROM community_bookmarks WHERE user_id=p_viewer AND post_id=p_content.id));
 ELSE result:=result||jsonb_build_object('postId',p_content.post_id,'rootId',p_content.root_id,'replyToId',p_content.reply_to_id,'tombstone',NOT visible,
   'replyCount',(SELECT count(*) FROM community_content ch WHERE ch.root_id=p_content.id AND community_comment_visible(p_viewer,ch.id))); END IF;
 IF p_admin THEN result:=result||jsonb_build_object('contentType',p_content.kind,'topicId',topic.id,'topicName',topic.name,'title',COALESCE(r.title,''),'language',COALESCE(r.language,'und'),'pinned',p_content.pinned,'locked',p_content.locked,'hasPendingRevision',p_content.pending_revision IS NOT NULL,
   'publishedImages',COALESCE((SELECT images FROM community_revisions WHERE content_id=p_content.id AND revision=p_content.public_revision),'[]'),'publishedBody',(SELECT body FROM community_revisions WHERE content_id=p_content.id AND revision=p_content.public_revision),'publishedTitle',(SELECT title FROM community_revisions WHERE content_id=p_content.id AND revision=p_content.public_revision)); END IF;
 RETURN result;
END $$;


CREATE OR REPLACE FUNCTION community_admin_read(p_user uuid,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE view_name text:=p_request->>'view';items jsonb:='[]';result jsonb;c community_content%ROWTYPE;a record;cur jsonb;
 n integer:=COALESCE((p_request->>'limit')::integer,20);seen integer:=0;bound text:=md5(p_user::text||(p_request-ARRAY['cursor','limit'])::text);
 snapshot timestamptz:=now();last_time timestamptz;last_id uuid;stamp timestamptz;item_id uuid;next_cursor jsonb;
 status_filter text:=COALESCE(p_request->>'status','pending');topic uuid:=community_topic_id(p_request->>'topicId');uid uuid:=(p_request->>'userId')::uuid;
 q text:=btrim(COALESCE(p_request->>'search',''));
BEGIN
 IF n NOT BETWEEN 1 AND 50 OR length(q)>200 OR status_filter NOT IN('pending','published','rejected','removed','all')
 OR(p_request?'targetType' AND p_request->>'targetType' NOT IN('post','comment')) OR(p_request?'topicId' AND topic IS NULL) THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
 IF view_name IN('overview','policy') THEN
  result:=community_config_json(p_user)-'actor';
  IF view_name='policy' THEN RETURN result;END IF;
  RETURN (result-'topics')||jsonb_build_object('stats',jsonb_build_object('posts',(SELECT count(*) FROM community_content WHERE kind='post' AND status<>'deleted'),
   'comments',(SELECT count(*) FROM community_content WHERE kind='comment' AND status<>'deleted'),'pending',(SELECT count(*) FROM community_content WHERE pending_revision IS NOT NULL),
   'removed',(SELECT count(*) FROM community_content WHERE status='removed'),'restrictions',(SELECT count(*) FROM community_accounts WHERE restricted AND(restricted_until IS NULL OR restricted_until>now()))));
 END IF;
 IF p_request->>'cursor' IS NOT NULL THEN
  BEGIN cur:=(p_request->>'cursor')::jsonb;snapshot:=(cur->>'snapshot')::timestamptz;last_time:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
   IF cur->>'bound' IS DISTINCT FROM bound OR snapshot IS NULL OR last_id IS NULL OR snapshot>now()+interval '5 seconds' THEN RAISE EXCEPTION 'cursor';END IF;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END;
 END IF;
 IF view_name='detail' THEN
  SELECT * INTO c FROM community_content WHERE id=(p_request->>'targetId')::uuid AND kind=p_request->>'targetType';
  IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  RETURN jsonb_build_object('item',community_content_json(p_user,c,true),
   'revisions',COALESCE((SELECT jsonb_agg(jsonb_build_object('revision',r.revision,'title',r.title,'body',r.body,'images',r.images,'language',r.language,'createdAt',r.created_at) ORDER BY r.revision DESC) FROM(SELECT * FROM community_revisions WHERE content_id=c.id ORDER BY revision DESC LIMIT 50)r),'[]'),
   'audit',COALESCE((SELECT jsonb_agg(jsonb_build_object('operation',r.operation,'reason',r.reason,'createdAt',r.created_at,'actorId',r.actor_id) ORDER BY r.id DESC) FROM(SELECT * FROM community_audit WHERE content_id=c.id ORDER BY id DESC LIMIT 50)r),'[]'),
   'reports',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',r.id,'status',r.status,'reasonCode',r.reason_code,'note',r.note,'createdAt',r.created_at) ORDER BY r.created_at DESC,r.id DESC) FROM(SELECT * FROM moderation_reports WHERE kind='community_'||c.kind AND target_key=c.id::text ORDER BY created_at DESC,id DESC LIMIT 50)r),'[]'));
 ELSIF view_name='queue' THEN
  FOR c IN SELECT x.* FROM community_content x WHERE x.created_at<=snapshot AND(last_id IS NULL OR(x.created_at,x.id)<(last_time,last_id))
   AND(status_filter='all' OR status_filter='pending' AND x.pending_revision IS NOT NULL OR status_filter<>'pending' AND x.status=status_filter)
   AND(topic IS NULL OR x.topic_id=topic) AND(uid IS NULL OR x.author_id=uid) AND(NOT p_request?'targetType' OR x.kind=p_request->>'targetType')
   AND(q='' OR EXISTS(SELECT 1 FROM community_revisions r WHERE r.content_id=x.id AND r.revision=COALESCE(x.pending_revision,x.public_revision,(SELECT max(revision) FROM community_revisions WHERE content_id=x.id)) AND to_tsvector('simple',r.title||' '||r.body) @@ plainto_tsquery('simple',q)))
   ORDER BY x.created_at DESC,x.id DESC LIMIT n+1 LOOP
   seen:=seen+1;IF seen>n THEN EXIT;END IF;items:=items||jsonb_build_array(community_content_json(p_user,c,true));stamp:=c.created_at;item_id:=c.id;
  END LOOP;
 ELSIF view_name='restrictions' THEN
  FOR a IN SELECT u.id,COALESCE(x.restricted,false) restricted,x.restricted_until,COALESCE(x.restriction_reason,'') reason,x.trust_override,COALESCE(x.admin_revision,0) revision
   FROM users u LEFT JOIN community_accounts x ON x.user_id=u.id
   WHERE(uid IS NOT NULL AND u.id=uid OR uid IS NULL AND(x.restricted OR x.trust_override IS NOT NULL)) AND(last_id IS NULL OR u.id>last_id)
   AND u.create_time<=snapshot ORDER BY u.id LIMIT n+1 LOOP
   seen:=seen+1;IF seen>n THEN EXIT;END IF;
   items:=items||jsonb_build_array(jsonb_build_object('userId',a.id,'author',community_author_json(a.id),'restricted',a.restricted AND(a.restricted_until IS NULL OR a.restricted_until>now()),'expiresAt',a.restricted_until,'reason',a.reason,'trustOverride',a.trust_override,'revision',a.revision));item_id:=a.id;
  END LOOP;
 ELSE RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
 IF seen>n THEN next_cursor:=jsonb_build_object('bound',bound,'snapshot',snapshot,'at',stamp,'id',item_id);END IF;
 RETURN jsonb_build_object('items',items,'nextCursor',CASE WHEN next_cursor IS NOT NULL THEN next_cursor::text ELSE NULL END);
END $$;

