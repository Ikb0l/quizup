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
   'revisions',COALESCE((SELECT jsonb_agg(jsonb_build_object('revision',r.revision,'title',r.title,'body',r.body,'language',r.language,'createdAt',r.created_at) ORDER BY r.revision DESC) FROM(SELECT * FROM community_revisions WHERE content_id=c.id ORDER BY revision DESC LIMIT 50)r),'[]'),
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

CREATE FUNCTION community_admin_write(p_admin uuid,p_telegram bigint,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE op text:=p_request->>'operation';req uuid:=(p_request->>'requestId')::uuid;fingerprint text:=md5('admin:'||p_request::text);saved community_receipts%ROWTYPE;
 reason text:=btrim(p_request->>'reason');expected integer:=(p_request->>'expectedRevision')::integer;decision text:=p_request->>'decision';
 policy community_policy%ROWTYPE;topic community_topics%ROWTYPE;c community_content%ROWTYPE;a community_accounts%ROWTYPE;r community_revisions%ROWTYPE;
 cid uuid:=(p_request->>'targetId')::uuid;uid uuid:=(p_request->>'userId')::uuid;tid uuid:=community_topic_id(p_request->>'topicId');pid uuid;
 before_value jsonb;after_value jsonb;result jsonb;revision integer;key_name text;v jsonb;limit_value integer;expiry timestamptz;value boolean;first_publish boolean;
BEGIN
 IF op NOT IN('moderate','policy','topic_policy','restriction','trust','pin','lock') OR req IS NULL OR expected IS NULL OR length(reason) NOT BETWEEN 5 AND 1000 OR reason IS NULL THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
 -- The target's admission lock also serializes restriction changes with posting.
 FOR pid IN SELECT DISTINCT id FROM unnest(ARRAY[p_admin,CASE WHEN op IN('restriction','trust') THEN uid END]) id WHERE id IS NOT NULL ORDER BY id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('community_actor:'||pid::text,0));
 END LOOP;
 SELECT * INTO saved FROM community_receipts WHERE actor_id=p_admin AND request_id=req;
 IF FOUND THEN IF saved.request_hash<>fingerprint OR saved.operation<>'admin_'||op THEN RAISE EXCEPTION 'COMMUNITY_REQUEST_CONFLICT';END IF;RETURN saved.response;END IF;
 IF op='policy' THEN SELECT * INTO policy FROM community_policy FOR UPDATE;ELSE SELECT * INTO policy FROM community_policy FOR SHARE;END IF;
 IF op='policy' THEN
  IF expected<>policy.revision THEN RAISE EXCEPTION 'COMMUNITY_STALE';END IF;
  FOREACH key_name IN ARRAY ARRAY['enabled','writeEnabled'] LOOP IF p_request?key_name AND jsonb_typeof(p_request->key_name)<>'boolean' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;END LOOP;
  IF p_request?'limits' THEN
   IF jsonb_typeof(p_request->'limits')<>'object' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   FOR key_name,v IN SELECT * FROM jsonb_each(p_request->'limits') LOOP
    IF NOT policy.limits?key_name OR jsonb_typeof(v)<>'number' OR (v#>>'{}')!~'^[0-9]+$' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
    limit_value:=(v#>>'{}')::integer;
    IF limit_value<(CASE WHEN key_name IN('trustAgeHours','trustMatches') THEN 0 ELSE 1 END) OR limit_value>(CASE key_name WHEN 'postLength' THEN 4000 WHEN 'titleLength' THEN 120 WHEN 'commentLength' THEN 1000 WHEN 'trustAgeHours' THEN 8760 WHEN 'trustMatches' THEN 1000 WHEN 'reportsPerDay' THEN 10 ELSE 10000 END) THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   END LOOP;
  END IF;
  before_value:=to_jsonb(policy);
  UPDATE community_policy SET enabled=COALESCE((p_request->>'enabled')::boolean,enabled),write_enabled=COALESCE((p_request->>'writeEnabled')::boolean,write_enabled),limits=limits||COALESCE(p_request->'limits','{}'),revision=community_policy.revision+1 RETURNING to_jsonb(community_policy),community_policy.revision INTO after_value,revision;
 ELSIF op='topic_policy' THEN
  SELECT * INTO topic FROM community_topics WHERE id=tid FOR UPDATE;IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  IF expected<>topic.revision THEN RAISE EXCEPTION 'COMMUNITY_STALE';END IF;
  FOREACH key_name IN ARRAY ARRAY['enabled','approvalRequired'] LOOP IF p_request?key_name AND jsonb_typeof(p_request->key_name)<>'boolean' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;END LOOP;
  before_value:=to_jsonb(topic);
  UPDATE community_topics SET enabled=COALESCE((p_request->>'enabled')::boolean,enabled),approval_required=COALESCE((p_request->>'approvalRequired')::boolean,approval_required),revision=community_topics.revision+1 WHERE id=tid RETURNING to_jsonb(community_topics),community_topics.revision INTO after_value,revision;
 ELSIF op IN('restriction','trust') THEN
  IF uid IS NULL OR NOT EXISTS(SELECT 1 FROM users WHERE id=uid) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  INSERT INTO community_accounts(user_id) VALUES(uid) ON CONFLICT DO NOTHING;
  SELECT * INTO a FROM community_accounts WHERE user_id=uid FOR UPDATE;
  IF expected<>a.admin_revision THEN RAISE EXCEPTION 'COMMUNITY_STALE';END IF;
  before_value:=to_jsonb(a);
  IF op='restriction' THEN
   IF jsonb_typeof(p_request->'value') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   value:=(p_request->>'value')::boolean;expiry:=(p_request->>'expiresAt')::timestamptz;
   IF value AND expiry IS NOT NULL AND(expiry<=now() OR expiry>now()+interval '10 years') THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   UPDATE community_accounts SET restricted=value,restricted_until=CASE WHEN value THEN expiry END,restriction_reason=reason,admin_revision=admin_revision+1 WHERE user_id=uid RETURNING to_jsonb(community_accounts),admin_revision INTO after_value,revision;
  ELSE
   IF NOT p_request?'trustOverride' OR jsonb_typeof(p_request->'trustOverride') NOT IN('boolean','null') THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   UPDATE community_accounts SET trust_override=(p_request->>'trustOverride')::boolean,admin_revision=admin_revision+1 WHERE user_id=uid RETURNING to_jsonb(community_accounts),admin_revision INTO after_value,revision;
  END IF;
 ELSE
  SELECT * INTO c FROM community_content WHERE id=cid AND kind=p_request->>'targetType';IF NOT FOUND THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  IF op='pin' THEN PERFORM pg_advisory_xact_lock(hashtextextended('community_pin:'||c.topic_id::text,0));END IF;
  PERFORM 1 FROM community_content WHERE id=COALESCE(c.post_id,c.id) FOR UPDATE;
  SELECT * INTO c FROM community_content WHERE id=cid FOR UPDATE;
  IF expected<>c.revision THEN RAISE EXCEPTION 'COMMUNITY_STALE';END IF;
  IF c.status='deleted' THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  before_value:=to_jsonb(c);
  IF op IN('pin','lock') THEN
   IF c.kind<>'post' OR c.status<>'published' OR jsonb_typeof(p_request->'value') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   value:=(p_request->>'value')::boolean;
   IF op='pin' AND value AND NOT c.pinned AND(SELECT count(*) FROM community_content WHERE topic_id=c.topic_id AND pinned AND status='published')>=3 THEN RAISE EXCEPTION 'COMMUNITY_PIN_LIMIT';END IF;
   UPDATE community_content SET pinned=CASE WHEN op='pin' THEN value ELSE pinned END,locked=CASE WHEN op='lock' THEN value ELSE locked END,revision=community_content.revision+1,updated_at=clock_timestamp() WHERE id=cid RETURNING * INTO c;
  ELSE
   IF decision NOT IN('approve','reject','remove','restore') OR decision IS NULL THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   IF decision IN('approve','reject') AND c.pending_revision IS NULL THEN RAISE EXCEPTION 'COMMUNITY_STALE';END IF;
   IF decision='remove' AND c.status<>'published' OR decision='restore' AND c.status NOT IN('removed','rejected') THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
   IF decision IN('approve','restore') THEN
    PERFORM 1 FROM community_topics WHERE id=c.topic_id FOR SHARE;
    IF NOT community_actor_active(c.author_id) OR NOT EXISTS(SELECT 1 FROM community_topics WHERE id=c.topic_id AND active AND enabled)
     OR c.kind='comment' AND NOT EXISTS(SELECT 1 FROM community_content WHERE id=c.post_id AND status='published') THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
   END IF;
   first_publish:=c.published_at IS NULL;
   SELECT * INTO r FROM community_revisions WHERE content_id=cid ORDER BY (community_revisions.revision=CASE WHEN decision='approve' THEN c.pending_revision ELSE COALESCE(c.public_revision,c.pending_revision) END) DESC NULLS LAST,community_revisions.revision DESC LIMIT 1;
   UPDATE community_content SET revision=community_content.revision+1,
    status=CASE WHEN decision IN('approve','restore') THEN 'published' WHEN decision='remove' THEN 'removed' WHEN public_revision IS NOT NULL THEN 'published' ELSE 'rejected' END,
    public_revision=CASE WHEN decision IN('approve','restore') THEN r.revision ELSE public_revision END,pending_revision=NULL,
    pinned=CASE WHEN decision='remove' THEN false ELSE pinned END,moderation_reason=reason,
    published_at=CASE WHEN decision IN('approve','restore') THEN COALESCE(published_at,clock_timestamp()) ELSE published_at END,updated_at=clock_timestamp() WHERE id=cid RETURNING * INTO c;
   IF first_publish AND c.kind='comment' AND c.status='published' THEN PERFORM community_enqueue_comment(cid);END IF;
   IF c.author_id IS NOT NULL THEN
    INSERT INTO community_outbox(event_key,recipient_id,actor_id,content_id,post_id,kind) VALUES('moderation:'||cid||':'||c.revision,c.author_id,NULL,cid,COALESCE(c.post_id,c.id),'moderation') ON CONFLICT DO NOTHING;
   END IF;
  END IF;
  after_value:=to_jsonb(c);revision:=c.revision;
 END IF;
 INSERT INTO community_audit(actor_id,content_id,subject_id,operation,reason,request_id,before_value,after_value)
 VALUES(p_admin,cid,COALESCE(uid,tid,cid),op||CASE WHEN op='moderate' THEN '_'||decision ELSE '' END,reason,req,before_value,after_value);
 INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value)
 VALUES(p_admin,p_telegram,'community_'||op,'community',COALESCE(cid,uid,tid)::text,before_value,after_value||jsonb_build_object('reason',reason,'requestId',req));
 result:=jsonb_build_object('success',true,'revision',revision);
 INSERT INTO community_receipts(actor_id,request_id,operation,request_hash,response) VALUES(p_admin,req,'admin_'||op,fingerprint,result);
 RETURN result;
END $$;
