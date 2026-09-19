CREATE FUNCTION community_actor_active(p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM users WHERE id=p_user AND (disable_time IS NULL OR disable_time<='1970-01-02 UTC'))
 AND NOT EXISTS(SELECT 1 FROM user_bans WHERE user_id=p_user AND is_active AND (is_permanent OR expires_at>now()))
$$;
CREATE FUNCTION community_author_visible(p_viewer uuid,p_author uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT p_author IS NOT NULL AND community_actor_active(p_author) AND NOT EXISTS(SELECT 1 FROM blocked_users
 WHERE(user_id=p_viewer AND blocked_user_id=p_author) OR(user_id=p_author AND blocked_user_id=p_viewer))
$$;
CREATE FUNCTION community_topic_id(p_value text) RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT id FROM community_topics WHERE id::text=p_value OR category_key=p_value ORDER BY(id::text=p_value) DESC,(category_id IS NOT NULL) DESC,active DESC,id LIMIT 1
$$;
CREATE FUNCTION community_is_restricted(p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((SELECT restricted AND (restricted_until IS NULL OR restricted_until>now()) FROM community_accounts WHERE user_id=p_user),false)
$$;
CREATE FUNCTION community_trusted(p_user uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((SELECT trust_override FROM community_accounts WHERE user_id=p_user),
 (SELECT create_time<=now()-((limits->>'trustAgeHours')::integer*interval '1 hour') FROM users,community_policy WHERE id=p_user)
 AND (SELECT count(*) FROM player_match_archive WHERE user_id=p_user AND summary->>'reason'='completed' AND review IS NOT NULL
 AND COALESCE(summary->>'testFixture','false')<>'true')>=(SELECT(limits->>'trustMatches')::integer FROM community_policy))
$$;
CREATE FUNCTION community_post_visible(p_user uuid,p_id uuid,p_owner boolean DEFAULT true) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM community_content c JOIN community_topics t ON t.id=c.topic_id CROSS JOIN community_policy policy
 WHERE c.id=p_id AND c.kind='post' AND policy.enabled AND t.enabled AND community_author_visible(p_user,c.author_id)
 AND(c.status='published' AND c.public_revision IS NOT NULL OR p_owner AND c.author_id=p_user AND c.status IN('pending','rejected','removed')))
$$;
CREATE FUNCTION community_comment_visible(p_user uuid,p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM community_content c WHERE c.id=p_id AND c.kind='comment' AND community_post_visible(p_user,c.post_id)
 AND community_author_visible(p_user,c.author_id) AND(c.status='published' AND c.public_revision IS NOT NULL OR c.author_id=p_user AND c.status IN('pending','rejected','removed')))
$$;
CREATE FUNCTION community_can_interact(p_user uuid,p_post uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT community_actor_active(p_user) AND NOT community_is_restricted(p_user) AND EXISTS(
 SELECT 1 FROM community_content c JOIN community_topics t ON t.id=c.topic_id CROSS JOIN community_policy policy
 WHERE c.id=p_post AND c.kind='post' AND c.status='published' AND NOT c.locked AND policy.enabled AND policy.write_enabled
 AND t.active AND t.enabled AND community_author_visible(p_user,c.author_id))
$$;
CREATE FUNCTION community_author_json(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('userId',id,'displayName',COALESCE(NULLIF(display_name,''),username),'avatarUrl',avatar_url) FROM users WHERE id=p_user
$$;
CREATE FUNCTION community_content_json(p_viewer uuid,p_content community_content,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r community_revisions%ROWTYPE;pending community_revisions%ROWTYPE;result jsonb;visible boolean;owner boolean;counts jsonb;my_reaction text;editable boolean;topic community_topics%ROWTYPE;
BEGIN
 owner:=p_content.author_id=p_viewer;
 visible:=p_admin OR CASE WHEN p_content.kind='post' THEN community_post_visible(p_viewer,p_content.id) ELSE community_comment_visible(p_viewer,p_content.id) END;
 SELECT * INTO topic FROM community_topics WHERE id=p_content.topic_id;
 SELECT * INTO r FROM community_revisions WHERE content_id=p_content.id ORDER BY (revision=CASE WHEN p_admin THEN COALESCE(p_content.pending_revision,p_content.public_revision,p_content.revision) WHEN p_content.status='published' THEN p_content.public_revision ELSE p_content.revision END) DESC,revision DESC LIMIT 1;
 IF (owner OR p_admin) AND p_content.pending_revision IS NOT NULL THEN SELECT * INTO pending FROM community_revisions WHERE content_id=p_content.id AND revision=p_content.pending_revision; END IF;
 SELECT jsonb_build_object('like',count(*) FILTER(WHERE reaction='like'),'helpful',count(*) FILTER(WHERE reaction='helpful'),'celebrate',count(*) FILTER(WHERE reaction='celebrate')) INTO counts FROM community_reactions WHERE content_id=p_content.id AND (p_admin OR community_author_visible(p_viewer,user_id));
 SELECT reaction INTO my_reaction FROM community_reactions WHERE content_id=p_content.id AND user_id=p_viewer;
 editable:=owner AND p_content.status NOT IN('removed','deleted') AND NOT community_is_restricted(p_viewer) AND topic.enabled AND topic.active AND (SELECT enabled AND write_enabled FROM community_policy);
 result:=jsonb_build_object('id',p_content.id,'authorId',CASE WHEN visible THEN p_content.author_id ELSE NULL END,'author',CASE WHEN visible THEN community_author_json(p_content.author_id) ELSE NULL END,
 'body',CASE WHEN visible THEN COALESCE(r.body,'') ELSE '' END,'status',CASE WHEN visible THEN p_content.status ELSE 'deleted' END,'revision',p_content.revision,
 'createdAt',p_content.created_at,'editedAt',p_content.edited_at,'reactionCounts',CASE WHEN visible THEN counts ELSE '{"like":0,"helpful":0,"celebrate":0}'::jsonb END,'myReaction',CASE WHEN visible THEN my_reaction ELSE NULL END,
 'canEdit',COALESCE(editable,false),'canDelete',COALESCE(owner AND p_content.status<>'deleted',false),'canInteract',visible AND p_content.status='published' AND community_can_interact(p_viewer,COALESCE(p_content.post_id,p_content.id)),
 'pendingRevision',CASE WHEN pending.content_id IS NOT NULL THEN jsonb_build_object('title',pending.title,'body',pending.body,'language',pending.language) ELSE NULL END,
 'moderationReason',CASE WHEN owner OR p_admin THEN p_content.moderation_reason ELSE NULL END);
 IF p_content.kind='post' THEN
  result:=result||jsonb_build_object('topicId',topic.id,'topicName',topic.name,'title',COALESCE(r.title,''),'language',COALESCE(r.language,'und'),'publishedAt',p_content.published_at,'pinned',p_content.pinned,'locked',p_content.locked,
   'commentCount',(SELECT count(*) FROM community_content ch WHERE ch.post_id=p_content.id AND community_comment_visible(p_viewer,ch.id)),
   'bookmarked',EXISTS(SELECT 1 FROM community_bookmarks WHERE user_id=p_viewer AND post_id=p_content.id));
 ELSE result:=result||jsonb_build_object('postId',p_content.post_id,'rootId',p_content.root_id,'replyToId',p_content.reply_to_id,'tombstone',NOT visible,
   'replyCount',(SELECT count(*) FROM community_content ch WHERE ch.root_id=p_content.id AND community_comment_visible(p_viewer,ch.id))); END IF;
 IF p_admin THEN result:=result||jsonb_build_object('contentType',p_content.kind,'topicId',topic.id,'topicName',topic.name,'title',COALESCE(r.title,''),'language',COALESCE(r.language,'und'),'pinned',p_content.pinned,'locked',p_content.locked,'hasPendingRevision',p_content.pending_revision IS NOT NULL,
   'publishedBody',(SELECT body FROM community_revisions WHERE content_id=p_content.id AND revision=p_content.public_revision),'publishedTitle',(SELECT title FROM community_revisions WHERE content_id=p_content.id AND revision=p_content.public_revision)); END IF;
 RETURN result;
END $$;
CREATE FUNCTION community_config_json(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('enabled',p.enabled,'writeEnabled',p.write_enabled,'revision',p.revision,'limits',p.limits,
 'actor',jsonb_build_object('trusted',community_trusted(p_user),'canWrite',p.enabled AND p.write_enabled AND NOT community_is_restricted(p_user),'restriction',CASE WHEN community_is_restricted(p_user) THEN(SELECT restriction_reason FROM community_accounts WHERE user_id=p_user) ELSE NULL END),
 'topics',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.id,'key',t.category_key,'name',t.name,'active',t.active,'communityEnabled',t.enabled,'approvalRequired',t.approval_required,'revision',t.revision,'canPost',p.enabled AND p.write_enabled AND t.active AND t.enabled AND NOT community_is_restricted(p_user)) ORDER BY t.name,t.id) FROM community_topics t),'[]')) FROM community_policy p
$$;
CREATE FUNCTION community_preferences_json(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('revision',COALESCE(a.revision,0),'discoverable',COALESCE(a.discoverable,false),'onboardingComplete',COALESCE(a.onboarding_complete,false),'notifications',COALESCE(a.notifications,'{"comments":true,"replies":true,"moderation":true}'::jsonb),
 'publicTopicIds',COALESCE((SELECT jsonb_agg(topic_id ORDER BY topic_id) FROM community_interests WHERE user_id=p_user),'[]'),
 'followedTopicIds',COALESCE((SELECT jsonb_agg(t.id ORDER BY t.id) FROM community_topics t JOIN storage s ON s.collection='topic_follows' AND s.key=t.category_key AND s.user_id=p_user),'[]'),
 'mutedAuthors',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',m.author_id,'name',CASE WHEN community_author_visible(p_user,m.author_id) THEN COALESCE(NULLIF(u.display_name,''),u.username) ELSE 'Player' END) ORDER BY m.author_id) FROM community_author_mutes m JOIN users u ON u.id=m.author_id WHERE m.user_id=p_user),'[]'),
 'mutedTopics',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) ORDER BY t.name,t.id) FROM community_topic_mutes m JOIN community_topics t ON t.id=m.topic_id WHERE m.user_id=p_user),'[]'),
 'hiddenPosts',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',h.post_id,'title',CASE WHEN community_post_visible(p_user,h.post_id) THEN COALESCE(NULLIF(r.title,''),left(r.body,80)) ELSE '' END) ORDER BY h.post_id) FROM community_hides h JOIN community_content c ON c.id=h.post_id LEFT JOIN community_revisions r ON r.content_id=c.id AND r.revision=c.public_revision WHERE h.user_id=p_user),'[]'))
 FROM(SELECT 1) one LEFT JOIN community_accounts a ON a.user_id=p_user
$$;
CREATE FUNCTION community_read(p_user uuid,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE view_name text:=p_request->>'view';scope_name text:=COALESCE(p_request->>'scope','discover');lang text:=COALESCE(p_request->>'language','all');q text:=btrim(COALESCE(p_request->>'search',''));
 topic uuid;uid uuid;pid uuid;root uuid;anchor uuid;c community_content%ROWTYPE;anchor_row community_content%ROWTYPE;items jsonb:='[]';pinned jsonb:='[]';next_cursor jsonb;cur jsonb;
 n integer:=COALESCE((p_request->>'limit')::integer,20);seen integer:=0;bound text;snapshot timestamptz:=now();last_time timestamptz;last_id uuid;stamp timestamptz;result jsonb;
BEGIN
 IF NOT community_actor_active(p_user) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE'; END IF;
 IF view_name='config' THEN RETURN community_config_json(p_user); END IF;
 IF NOT(SELECT enabled FROM community_policy) THEN RAISE EXCEPTION 'COMMUNITY_DISABLED'; END IF;
 IF view_name='preferences' THEN RETURN community_preferences_json(p_user); END IF;
 IF n NOT BETWEEN 1 AND 50 OR length(q)>200 OR lang NOT IN('all','en','uz','und') THEN RAISE EXCEPTION 'COMMUNITY_INVALID'; END IF;
 bound:=md5(p_user::text||(p_request-ARRAY['cursor','limit'])::text);
 IF p_request->>'cursor' IS NOT NULL THEN
  BEGIN cur:=(p_request->>'cursor')::jsonb; snapshot:=(cur->>'snapshot')::timestamptz;last_time:=(cur->>'at')::timestamptz;last_id:=(cur->>'id')::uuid;
   IF cur->>'bound' IS DISTINCT FROM bound OR snapshot IS NULL OR last_time IS NULL OR last_id IS NULL OR snapshot>now()+interval '5 seconds' THEN RAISE EXCEPTION 'cursor'; END IF;
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'COMMUNITY_INVALID'; END;
 END IF;
 IF p_request ? 'topicId' THEN topic:=community_topic_id(p_request->>'topicId');IF topic IS NULL THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF; END IF;
 IF p_request ? 'userId' THEN uid:=(p_request->>'userId')::uuid;END IF;
 IF p_request ? 'postId' THEN pid:=(p_request->>'postId')::uuid;END IF;
 IF view_name='post' THEN
  IF NOT community_post_visible(p_user,pid) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE'; END IF;
  SELECT * INTO c FROM community_content WHERE id=pid;
  result:=jsonb_build_object('post',community_content_json(p_user,c));
  IF p_request->>'anchorId' IS NOT NULL THEN
   anchor:=(p_request->>'anchorId')::uuid;
   SELECT * INTO anchor_row FROM community_content WHERE id=anchor AND post_id=pid AND community_comment_visible(p_user,id);
   IF FOUND THEN result:=result||jsonb_build_object('anchor',jsonb_build_object('rootId',anchor_row.root_id,'commentId',anchor_row.id)); END IF;
  END IF;RETURN result;
 ELSIF view_name='comments' THEN
  IF NOT community_post_visible(p_user,pid) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE'; END IF;
  root:=(p_request->>'rootId')::uuid;
  IF root IS NOT NULL AND NOT EXISTS(SELECT 1 FROM community_content WHERE id=root AND post_id=pid AND root_id IS NULL) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE';END IF;
  IF p_request->>'anchorId' IS NOT NULL AND cur IS NULL THEN
   SELECT * INTO anchor_row FROM community_content WHERE id=(p_request->>'anchorId')::uuid AND post_id=pid AND community_comment_visible(p_user,id);
   IF FOUND THEN
    IF root IS NULL AND anchor_row.root_id IS NOT NULL THEN SELECT * INTO anchor_row FROM community_content WHERE id=anchor_row.root_id; END IF;
    IF root IS NOT DISTINCT FROM anchor_row.root_id THEN last_time:=anchor_row.created_at;last_id:='00000000-0000-0000-0000-000000000000'; END IF;
   END IF;
  END IF;
  FOR c IN SELECT * FROM community_content x WHERE x.kind='comment' AND x.post_id=pid AND x.root_id IS NOT DISTINCT FROM root AND x.created_at<=snapshot
   AND(community_comment_visible(p_user,x.id) OR root IS NULL AND EXISTS(SELECT 1 FROM community_content ch WHERE ch.root_id=x.id AND community_comment_visible(p_user,ch.id)))
   AND(last_time IS NULL OR(x.created_at,x.id)>(last_time,last_id)) ORDER BY x.created_at,x.id LIMIT n+1 LOOP
   seen:=seen+1;IF seen>n THEN EXIT;END IF;items:=items||jsonb_build_array(community_content_json(p_user,c));stamp:=c.created_at;uid:=c.id;
  END LOOP;
  IF seen>n THEN next_cursor:=jsonb_build_object('bound',bound,'snapshot',snapshot,'at',stamp,'id',uid);END IF;
  RETURN jsonb_build_object('items',items,'nextCursor',CASE WHEN next_cursor IS NOT NULL THEN next_cursor::text ELSE NULL END);
 ELSIF view_name='feed' THEN
  IF scope_name NOT IN('following','discover','topic','profile','saved','mine') OR scope_name='topic' AND topic IS NULL OR scope_name='profile' AND uid IS NULL THEN RAISE EXCEPTION 'COMMUNITY_INVALID';END IF;
  IF scope_name='profile' AND NOT community_author_visible(p_user,uid) THEN RAISE EXCEPTION 'COMMUNITY_UNAVAILABLE'; END IF;
  IF scope_name='topic' AND cur IS NULL AND q='' THEN
   SELECT COALESCE(jsonb_agg(community_content_json(p_user,x) ORDER BY x.published_at DESC,x.id DESC),'[]') INTO pinned FROM community_content x
   WHERE x.kind='post' AND x.topic_id=topic AND x.pinned AND x.published_at<=snapshot AND NOT EXISTS(SELECT 1 FROM community_hides h WHERE h.user_id=p_user AND h.post_id=x.id) AND x.status='published' AND community_post_visible(p_user,x.id,false) AND(lang='all' OR EXISTS(SELECT 1 FROM community_revisions r WHERE r.content_id=x.id AND r.revision=x.public_revision AND r.language=lang));
  END IF;
  FOR c IN SELECT x.* FROM community_content x JOIN community_revisions r ON r.content_id=x.id AND r.revision=CASE WHEN scope_name='mine' AND x.status<>'published' THEN (SELECT max(revision) FROM community_revisions WHERE content_id=x.id) ELSE x.public_revision END
   WHERE x.kind='post' AND community_post_visible(p_user,x.id,scope_name='mine')
   AND(scope_name='mine' AND x.author_id=p_user OR scope_name<>'mine' AND x.status='published')
   AND(scope_name<>'topic' OR x.topic_id=topic) AND(scope_name<>'profile' OR x.author_id=uid)
   AND(scope_name<>'saved' OR EXISTS(SELECT 1 FROM community_bookmarks b WHERE b.user_id=p_user AND b.post_id=x.id))
   AND(scope_name<>'following' OR x.author_id=p_user OR EXISTS(SELECT 1 FROM player_follows f WHERE f.follower_id=p_user AND f.followed_id=x.author_id)
     OR EXISTS(SELECT 1 FROM community_topics t JOIN storage s ON s.collection='topic_follows' AND s.user_id=p_user AND s.key=t.category_key WHERE t.id=x.topic_id))
   AND(scope_name NOT IN('discover','following') OR NOT EXISTS(SELECT 1 FROM community_author_mutes m WHERE m.user_id=p_user AND m.author_id=x.author_id)
     AND NOT EXISTS(SELECT 1 FROM community_topic_mutes m WHERE m.user_id=p_user AND m.topic_id=x.topic_id))
   AND(scope_name IN('mine','saved','profile') OR NOT EXISTS(SELECT 1 FROM community_hides h WHERE h.user_id=p_user AND h.post_id=x.id))
   AND NOT(scope_name='topic' AND x.pinned AND q='')
   AND(q='' OR to_tsvector('simple',r.title||' '||r.body) @@ plainto_tsquery('simple',q)) AND(lang='all' OR r.language=lang)
   AND COALESCE(x.published_at,x.created_at)<=snapshot AND(last_time IS NULL OR(COALESCE(x.published_at,x.created_at),x.id)<(last_time,last_id))
   ORDER BY COALESCE(x.published_at,x.created_at) DESC,x.id DESC LIMIT n+1 LOOP
   seen:=seen+1;IF seen>n THEN EXIT;END IF;items:=items||jsonb_build_array(community_content_json(p_user,c));stamp:=COALESCE(c.published_at,c.created_at);anchor:=c.id;
  END LOOP;
  IF seen>n THEN next_cursor:=jsonb_build_object('bound',bound,'snapshot',snapshot,'at',stamp,'id',anchor);END IF;
  RETURN jsonb_build_object('items',items,'pinned',pinned,'snapshot',snapshot,'nextCursor',CASE WHEN next_cursor IS NOT NULL THEN next_cursor::text ELSE NULL END);
 ELSIF view_name='discover' THEN
  SELECT COALESCE(jsonb_agg(x.item ORDER BY x.score DESC,x.name,x.id),'[]') INTO items FROM(
   SELECT t.id,t.name,jsonb_build_object('id',t.id,'name',t.name,'postCount',activity.n,'reason',CASE WHEN played.n>0 THEN 'played' WHEN related.yes THEN 'related' WHEN activity.n>0 THEN 'active' ELSE 'explore' END) item,CASE WHEN played.n>0 THEN 3 WHEN related.yes THEN 2 WHEN activity.n>0 THEN 1 ELSE 0 END score
   FROM community_topics t CROSS JOIN LATERAL(SELECT count(*) n FROM community_content p WHERE p.topic_id=t.id AND p.kind='post' AND p.published_at>now()-interval '30 days' AND p.status='published' AND community_post_visible(p_user,p.id,false) AND NOT EXISTS(SELECT 1 FROM community_hides h WHERE h.user_id=p_user AND h.post_id=p.id) AND NOT EXISTS(SELECT 1 FROM community_author_mutes m WHERE m.user_id=p_user AND m.author_id=p.author_id)) activity
   CROSS JOIN LATERAL(SELECT count(*) n FROM player_match_archive m WHERE m.user_id=p_user AND m.category=t.category_key AND m.summary->>'reason'='completed' AND m.completed_at_ms>(extract(epoch FROM now()-interval '90 days')*1000)::bigint) played
   CROSS JOIN LATERAL(SELECT EXISTS(SELECT 1 FROM categories candidate JOIN categories followed ON followed.parent_id=candidate.parent_id OR followed.id=candidate.parent_id OR followed.parent_id=candidate.id JOIN storage s ON s.collection='topic_follows' AND s.user_id=p_user AND s.key=followed.category_key WHERE candidate.id=t.category_id AND followed.id<>candidate.id) yes) related
   WHERE t.active AND t.enabled AND NOT EXISTS(SELECT 1 FROM community_topic_mutes m WHERE m.user_id=p_user AND m.topic_id=t.id)
   ORDER BY score DESC,t.name,t.id LIMIT 12)x;
  SELECT COALESCE(jsonb_agg(x.item ORDER BY x.shared DESC,x.user_id),'[]') INTO result FROM(
   SELECT a.user_id,count(*) shared,jsonb_build_object('author',community_author_json(a.user_id)||jsonb_build_object('following',EXISTS(SELECT 1 FROM player_follows f WHERE f.follower_id=p_user AND f.followed_id=a.user_id)),
    'sharedTopics',jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) ORDER BY t.name,t.id)) item
   FROM community_accounts a JOIN community_interests i ON i.user_id=a.user_id JOIN community_topics t ON t.id=i.topic_id
   WHERE a.user_id<>p_user AND a.discoverable AND t.active AND t.enabled AND community_author_visible(p_user,a.user_id)
    AND EXISTS(SELECT 1 FROM storage s WHERE s.collection='topic_follows' AND s.user_id=p_user AND s.key=t.category_key)
    AND NOT EXISTS(SELECT 1 FROM community_author_mutes m WHERE m.user_id=p_user AND m.author_id=a.user_id)
   GROUP BY a.user_id ORDER BY shared DESC,a.user_id LIMIT 12)x;
  RETURN jsonb_build_object('topics',items,'players',result);
 END IF;
 RAISE EXCEPTION 'COMMUNITY_INVALID';
END $$;
