-- Only a linked tournament can undo its own in-play disqualification.
-- Keep the original verification reason for reinstatement. The frozen order,
-- historical season place and immutable qualifier honor remain untouched.
ALTER TABLE season_championship_candidates ADD COLUMN tournament_disqualification jsonb;

CREATE FUNCTION season_sync_online_disqualifications(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE tid uuid;
BEGIN
 -- Both callers own the source season and championship locks. Read the
 -- tournament roster without taking tournament locks in the reverse order.
 SELECT tournament_id INTO tid FROM season_championships WHERE id=p_id AND state='check_in';
 IF tid IS NULL THEN RETURN; END IF;
 UPDATE season_championship_candidates a SET
  tournament_disqualification=CASE WHEN p.status='disqualified' THEN jsonb_build_object('reviewReason',a.review_reason) END,
  review=CASE WHEN p.status='disqualified' THEN 'disqualified' ELSE 'verified' END,
  invitation=CASE WHEN p.status='disqualified' THEN 'disqualified' ELSE 'accepted' END,
  review_reason=CASE WHEN p.status='disqualified' THEN 'Disqualified in the linked tournament'
    ELSE a.tournament_disqualification->>'reviewReason' END,
  revision=a.revision+1
 FROM tournament_participants p
 WHERE a.championship_id=p_id AND p.tournament_id=tid AND p.user_id=a.user_id
  AND ((p.status='disqualified' AND a.review='verified' AND a.invitation='accepted')
   OR (p.status IN('active','registered','eliminated','winner') AND a.tournament_disqualification IS NOT NULL
       AND a.review='disqualified' AND a.invitation='disqualified' AND season_account_eligible(a.user_id)));
 IF FOUND THEN
  UPDATE season_championships SET revision=revision+1,updated_at=clock_timestamp() WHERE id=p_id;
 END IF;
END $$;

-- Sync before rendering the next worker snapshot and before any direct
-- publication. These two checkpoints also cover manual and reviewed results.
DO $migration$
DECLARE d text; revised text;
BEGIN
 d=pg_get_functiondef('season_online_championship_tick(uuid,boolean)'::regprocedure);
 revised=replace(d,' IF c.tournament_id IS NOT NULL THEN',
 $new$ IF c.tournament_id IS NOT NULL THEN
  PERFORM season_sync_online_disqualifications(c.id);$new$);
 IF d=revised THEN RAISE EXCEPTION 'Unexpected online championship tick'; END IF;
 EXECUTE revised;
 d=pg_get_functiondef('season_online_championship_finish(uuid)'::regprocedure);
 revised=replace(d,' -- A never-played bracket',
 $new$ PERFORM season_sync_online_disqualifications(c.id);
 -- A never-played bracket$new$);
 IF d=revised THEN RAISE EXCEPTION 'Unexpected online championship finish'; END IF;
 EXECUTE revised;
END $migration$;

-- Keep invitation copy and the stored language keys consistent across inbox
-- consumers, including reserve promotions and older in-person event configs.
CREATE OR REPLACE FUNCTION season_championship_reseat(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
 c season_championships%ROWTYPE;
 a season_championship_candidates%ROWTYPE;
 desired text;
 seat integer=0;
 cap integer;
 notice uuid;
 promoted boolean;
 online boolean;
 template text;
 title_en text;
 title_uz text;
 body_en text;
 body_uz text;
BEGIN
 SELECT * INTO c FROM season_championships WHERE id=p_id FOR UPDATE;
 IF c.state<>'inviting' THEN RETURN; END IF;
 cap=(c.config->>'capacity')::integer;
 online=coalesce(c.config->>'delivery','in_person')='online';
 FOR a IN SELECT * FROM season_championship_candidates WHERE championship_id=p_id ORDER BY qualification_order FOR UPDATE LOOP
  IF a.review='disqualified' THEN desired='disqualified';
  ELSIF a.invitation IN('declined','expired') THEN desired=a.invitation;
  ELSE
   seat=seat+1;
   IF seat>cap THEN desired='waitlisted';
   ELSIF a.invitation IN('accepted','checked_in') THEN desired=a.invitation;
   ELSIF a.review='pending' THEN desired='review_pending';
   ELSIF season_ms(clock_timestamp())>=(c.config->>'rsvpDeadlineMs')::bigint THEN desired='expired';
   ELSE desired='invited'; END IF;
  END IF;
  IF a.invitation=desired THEN CONTINUE; END IF;
  UPDATE season_championship_candidates SET invitation=desired,revision=revision+1,
   invited_at=CASE WHEN desired='invited' THEN coalesce(invited_at,clock_timestamp()) ELSE invited_at END
  WHERE championship_id=p_id AND user_id=a.user_id;
  IF desired<>'invited' THEN CONTINUE; END IF;
  INSERT INTO season_championship_honors(championship_id,user_id,kind) VALUES(p_id,a.user_id,'qualifier') ON CONFLICT DO NOTHING;
  notice=gen_random_uuid();
  INSERT INTO season_championship_notices(championship_id,user_id,event_key,notification_id)
  VALUES(p_id,a.user_id,'invitation',notice) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN CONTINUE; END IF;
  promoted=a.invitation='waitlisted';
  template=CASE WHEN online THEN 'championship.online.' ELSE 'championship.' END
   ||CASE WHEN promoted THEN 'promotionNotification' ELSE 'invitationNotification' END;
  IF online THEN
   title_en=CASE WHEN promoted THEN 'A place is available in the online final' ELSE 'Online final invitation' END;
   title_uz=CASE WHEN promoted THEN 'Onlayn finalda siz uchun joy bo‘shadi' ELSE 'Onlayn finalga taklif' END;
   body_en=CASE WHEN promoted THEN 'You have moved up from the reserve list. Confirm your place in the online final before the deadline.'
    ELSE 'You qualified for the online final. Accept or decline your invitation before the deadline.' END;
   body_uz=CASE WHEN promoted THEN 'Zaxira ro‘yxatidan onlayn finalga taklif qilindingiz. Belgilangan muddatgacha ishtirokingizni tasdiqlang.'
    ELSE 'Onlayn finalga yo‘llanma oldingiz. Belgilangan muddatgacha taklifni qabul qiling yoki rad eting.' END;
  ELSE
   title_en=CASE WHEN promoted THEN 'A place is available in the offline final' ELSE 'Offline final invitation' END;
   title_uz=CASE WHEN promoted THEN 'Jonli finalda siz uchun joy bo‘shadi' ELSE 'Chempionatning jonli finaliga taklif' END;
   body_en=CASE WHEN promoted THEN 'You have moved up from the reserve list. Confirm attendance or decline before the deadline.'
    ELSE 'Your qualification is verified. Confirm attendance or decline before the deadline.' END;
   body_uz=CASE WHEN promoted THEN 'Zaxira ro‘yxatidan finalga taklif qilindingiz. Belgilangan muddatgacha ishtirokingizni tasdiqlang yoki taklifni rad eting.'
    ELSE 'Jonli finalga yo‘llanmangiz tasdiqlandi. Belgilangan muddatgacha ishtirokingizni tasdiqlang yoki taklifni rad eting.' END;
  END IF;
  INSERT INTO notifications(id,user_id,type,title,body,data,action_url) VALUES(notice,a.user_id,'system',title_en,body_en,
   jsonb_build_object('type','season_championship_invitation','seasonId',c.season_id,'championshipId',c.id,
    'titleKey',template||'Title','bodyKey',template||'Body',
    'localizedTitle',jsonb_build_object('en',title_en,'uz',title_uz),'localizedBody',jsonb_build_object('en',body_en,'uz',body_uz)),
   '/season/'||c.season_id||'?tab=championship');
 END LOOP;
END $$;
