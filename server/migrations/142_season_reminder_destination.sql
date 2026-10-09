-- Keep stored reminders compatible with the client season route.
CREATE OR REPLACE FUNCTION season_championship_remind(p_limit integer DEFAULT 20) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE a record;notice uuid;n integer=0;
BEGIN
 IF NOT(SELECT delivery_enabled FROM season_control WHERE singleton) THEN RETURN 0;END IF;
 FOR a IN SELECT c.id,c.season_id,x.user_id FROM season_championships c
  JOIN season_championship_candidates x ON x.championship_id=c.id
  JOIN seasons s ON s.id=c.season_id AND s.outcome_revision=c.outcome_revision
  WHERE c.state='inviting' AND x.review='verified' AND x.invitation='invited' AND season_account_eligible(x.user_id)
   AND (c.config->>'rsvpDeadlineMs')::bigint>season_ms(clock_timestamp())
   AND (c.config->>'rsvpDeadlineMs')::bigint<=season_ms(clock_timestamp()+interval '1 day')
   AND x.invited_at<=clock_timestamp()-interval '1 hour'
   AND NOT EXISTS(SELECT 1 FROM season_championship_notices z WHERE z.championship_id=c.id AND z.user_id=x.user_id AND z.event_key='rsvp_reminder')
  ORDER BY c.id,x.qualification_order LIMIT greatest(1,least(p_limit,100)) FOR UPDATE OF x SKIP LOCKED LOOP
  notice=gen_random_uuid();
  INSERT INTO season_championship_notices(championship_id,user_id,event_key,notification_id)
  VALUES(a.id,a.user_id,'rsvp_reminder',notice) ON CONFLICT DO NOTHING;
  IF FOUND THEN
   INSERT INTO notifications(id,user_id,type,title,body,data,action_url)
   VALUES(notice,a.user_id,'system','Your final invitation closes soon','Accept or decline your invitation before the deadline.',
    jsonb_build_object('type','season_championship_reminder','seasonId',a.season_id,'championshipId',a.id,
     'titleKey','championship.reminderNotificationTitle','bodyKey','championship.reminderNotificationBody'),'/season/'||a.season_id||'?tab=championship');
   n=n+1;
  END IF;
 END LOOP;
 RETURN n;
END $$;
