-- Keep report snapshots and SQL-only labels consistent with editable profiles.
CREATE OR REPLACE FUNCTION community_author_json(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('userId',u.id,'displayName',COALESCE(NULLIF(btrim(o.value->>'displayName'),''),NULLIF(btrim(u.display_name),''),
  NULLIF(btrim(concat_ws(' ',t.value->>'firstName',t.value->>'lastName')),''),NULLIF(t.value->>'username',''),
  CASE WHEN u.username!~'_[0-9]{5,20}$' THEN NULLIF(u.username,'') END,'Player'),
  'avatarUrl',CASE WHEN o.value->>'avatarMode'='telegram' THEN COALESCE(t.value->>'photoUrl',t.value->>'photo_url','')
   ELSE COALESCE(o.value->>'avatarUrl',NULLIF(u.avatar_url,''),t.value->>'photoUrl',t.value->>'photo_url','') END)
 FROM users u LEFT JOIN storage o ON o.user_id=u.id AND o.collection='player_data' AND o.key='profile_overrides'
 LEFT JOIN storage t ON t.user_id=u.id AND t.collection='player_data' AND t.key='telegram' WHERE u.id=p_user
$$;

-- Locked discussions expose the same edit affordances that mutation admission allows.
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

-- Keep fallback internal links aligned with the player route.
CREATE OR REPLACE FUNCTION community_dispatch(p_limit integer DEFAULT 30) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE event community_outbox%ROWTYPE;payload jsonb;sent integer:=0;skipped integer:=0;locale text;allowed boolean;
BEGIN
 IF NOT(SELECT enabled FROM community_policy) THEN RETURN jsonb_build_object('sent',0,'skipped',0);END IF;
 FOR event IN SELECT * FROM community_outbox WHERE delivered_at IS NULL ORDER BY created_at,id LIMIT least(100,greatest(1,p_limit)) FOR UPDATE SKIP LOCKED LOOP
  payload:=jsonb_build_object('type','community','communityEventId',event.id,'postId',event.post_id,'kind',event.kind);
  IF event.content_id<>event.post_id THEN payload:=payload||jsonb_build_object('commentId',event.content_id);END IF;
  allowed:=event.created_at>now()-interval '7 days' AND community_notification_visible(event.recipient_id,payload);
  IF allowed THEN
   SELECT COALESCE(value->>'language','en') INTO locale FROM storage WHERE collection='settings' AND key='preferences' AND user_id=event.recipient_id;
   INSERT INTO notifications(user_id,type,title,body,data,action_url)
    VALUES(event.recipient_id,'community',CASE WHEN locale='uz' THEN 'Hamjamiyat' ELSE 'Community' END,
     CASE WHEN locale='uz' THEN CASE event.kind WHEN 'comments' THEN 'Muhokamangizga yangi fikr bildirildi.' WHEN 'replies' THEN 'Fikringizga yangi javob bor.' ELSE 'Yozuvingiz ko‘rib chiqildi.' END
      ELSE CASE event.kind WHEN 'comments' THEN 'Someone commented on your discussion.' WHEN 'replies' THEN 'Someone replied to your comment.' ELSE 'Your contribution has been reviewed.' END END,
     payload,'/community/posts/'||event.post_id) ON CONFLICT DO NOTHING;
   sent:=sent+1;
  ELSE skipped:=skipped+1;END IF;
  UPDATE community_outbox SET delivered_at=clock_timestamp(),skipped=NOT allowed WHERE id=event.id;
 END LOOP;
 DELETE FROM community_rate_buckets WHERE start_at<now()-interval '2 days';
 RETURN jsonb_build_object('sent',sent,'skipped',skipped);
END $$;

