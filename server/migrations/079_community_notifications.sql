-- This same predicate is used at delivery and every inbox/count read. Old links
-- cannot bypass a later block, takedown, private preference or disabled topic.
CREATE FUNCTION community_notification_visible(p_user uuid,p_data jsonb) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE event community_outbox%ROWTYPE;c community_content%ROWTYPE;pref jsonb;
BEGIN
 SELECT * INTO event FROM community_outbox WHERE id::text=p_data->>'communityEventId' AND recipient_id=p_user;
 IF NOT FOUND OR event.skipped OR NOT community_actor_active(p_user) OR NOT(SELECT enabled FROM community_policy) THEN RETURN false;END IF;
 SELECT * INTO c FROM community_content WHERE id=event.content_id;
 IF NOT FOUND OR c.status='deleted' THEN RETURN false;END IF;
 SELECT notifications INTO pref FROM community_accounts WHERE user_id=p_user;
 IF NOT COALESCE((pref->>event.kind)::boolean,true) THEN RETURN false;END IF;
 IF event.kind='moderation' THEN
  RETURN c.author_id=p_user AND CASE WHEN c.kind='post' THEN community_post_visible(p_user,c.id) ELSE community_comment_visible(p_user,c.id) END;
 END IF;
 RETURN community_post_visible(p_user,event.post_id,false) AND community_comment_visible(p_user,c.id) AND c.status='published'
  AND community_author_visible(p_user,event.actor_id)
  AND NOT EXISTS(SELECT 1 FROM community_author_mutes WHERE user_id=p_user AND author_id=event.actor_id)
  AND NOT EXISTS(SELECT 1 FROM community_topic_mutes WHERE user_id=p_user AND topic_id=c.topic_id)
  AND NOT EXISTS(SELECT 1 FROM community_hides WHERE user_id=p_user AND post_id=event.post_id);
END $$;

CREATE FUNCTION community_dispatch(p_limit integer DEFAULT 30) RETURNS jsonb LANGUAGE plpgsql AS $$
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
     payload,'/community/post/'||event.post_id) ON CONFLICT DO NOTHING;
   sent:=sent+1;
  ELSE skipped:=skipped+1;END IF;
  UPDATE community_outbox SET delivered_at=clock_timestamp(),skipped=NOT allowed WHERE id=event.id;
 END LOOP;
 DELETE FROM community_rate_buckets WHERE start_at<now()-interval '2 days';
 RETURN jsonb_build_object('sent',sent,'skipped',skipped);
END $$;

CREATE FUNCTION community_block_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 -- The existing block trigger owns the canonical pair lock.
 UPDATE community_outbox SET skipped=true,delivered_at=COALESCE(delivered_at,now())
 WHERE(recipient_id=NEW.user_id AND actor_id=NEW.blocked_user_id) OR(recipient_id=NEW.blocked_user_id AND actor_id=NEW.user_id);
 DELETE FROM notifications n USING community_outbox o WHERE n.type='community' AND n.data->>'communityEventId'=o.id::text AND o.skipped
  AND((o.recipient_id=NEW.user_id AND o.actor_id=NEW.blocked_user_id) OR(o.recipient_id=NEW.blocked_user_id AND o.actor_id=NEW.user_id));
 RETURN NEW;
END $$;
CREATE TRIGGER community_block_cleanup AFTER INSERT ON blocked_users FOR EACH ROW EXECUTE FUNCTION community_block_cleanup();
CREATE INDEX community_reports_target ON moderation_reports(kind,target_key,created_at DESC) WHERE kind IN('community_post','community_comment');
CREATE INDEX community_outbox_visibility ON community_outbox(recipient_id,actor_id) WHERE NOT skipped;
