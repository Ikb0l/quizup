-- Keep expired mixed invitations consistent with public-entry eligibility.
-- No existing invitation or participant is changed by applying this migration.

CREATE OR REPLACE FUNCTION tournament_invitation_register(p_event uuid,p_user uuid,p_mmr integer) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; invitation tournament_invitations%ROWTYPE; source text='public'; slots integer; admitted uuid; next_position integer; rating jsonb;
BEGIN
 SELECT * INTO t FROM tournaments WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR t.eligibility_mode NOT IN('selected','mixed') THEN RAISE EXCEPTION 'Invitation event required'; END IF;
 IF t.status<>'registration' OR now() NOT BETWEEN t.registration_start AND t.registration_end OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) THEN RAISE EXCEPTION 'Tournament roster is closed'; END IF;
 IF NOT competition_account_eligible(p_user) THEN RAISE EXCEPTION 'Account is not eligible'; END IF;
 SELECT CASE WHEN t.rating_source='topic' THEN value->t.rating_topic ELSE value END INTO rating FROM storage WHERE user_id=p_user AND collection='player_data' AND key=CASE WHEN t.rating_source='topic' THEN 'category_mmr' ELSE 'global_mmr' END;
 p_mmr=CASE WHEN competition_number(rating->'mmr') BETWEEN 0 AND 10000 AND competition_number(rating->'mmr')=trunc(competition_number(rating->'mmr')) THEN competition_number(rating->'mmr')::integer END;
 SELECT * INTO invitation FROM tournament_invitations WHERE tournament_id=t.id AND user_id=p_user;
 -- Read APIs already expose these invitations as expired. An explicit mixed
 -- public entry must use the same state, then recheck rating and public quota.
 -- Keep selected-only entry closed and never move a reserve automatically.
 IF t.eligibility_mode='mixed' AND (
   invitation.status='invited' AND now()>(t.qualification_rules->>'acceptBy')::timestamptz
   OR invitation.status IN('accepted','waitlisted') AND now()>(t.qualification_rules->>'checkInDeadline')::timestamptz
 ) THEN
  UPDATE tournament_invitations SET status='expired',updated_at=now() WHERE tournament_id=t.id AND user_id=p_user;
  -- A former reserve starts behind existing public waiters, not at its old
  -- reserved-lane position. The upsert below reuses its historical queue row.
  UPDATE tournament_waitlist SET status='expired' WHERE tournament_id=t.id AND user_id=p_user AND status='waiting';
  INSERT INTO tournament_invitation_audit(tournament_id,user_id,actor_id,action,reason)
   VALUES(t.id,p_user,p_user,'expire','Invitation deadline passed before explicit public entry');
  invitation.status='expired';
 END IF;
 IF invitation.status IN('accepted','waitlisted','checked_in') THEN
  source='invitation';
  IF now()>(t.qualification_rules->>'checkInDeadline')::timestamptz THEN RAISE EXCEPTION 'Invitation check-in has closed'; END IF;
 ELSIF t.eligibility_mode='selected' OR invitation.status='invited' THEN RAISE EXCEPTION 'Accept your invitation before checking in';
 ELSIF p_mmr IS NULL OR p_mmr NOT BETWEEN t.min_mmr AND t.max_mmr THEN RAISE EXCEPTION 'Rating outside tournament range'; END IF;
 SELECT id INTO admitted FROM tournament_participants WHERE tournament_id=t.id AND user_id=p_user AND status IN('registered','checked_in','active');
 IF admitted IS NOT NULL THEN RETURN jsonb_build_object('success',true,'participantId',admitted); END IF;
 slots=CASE WHEN source='invitation' THEN (t.qualification_rules->>'reservedSlots')::integer ELSE t.bracket_size-(t.qualification_rules->>'reservedSlots')::integer END;
 IF (SELECT count(*) FROM tournament_participants WHERE tournament_id=t.id AND admission_source=source AND status IN('registered','checked_in','active','eliminated','winner'))<slots THEN
  -- Reuse only an unplayed, unbracketed historical entry after explicit re-invitation.
  UPDATE tournament_participants SET status='checked_in',admission_source=source,mmr_at_registration=coalesce(p_mmr,0),checked_in_at=now()
    WHERE tournament_id=t.id AND user_id=p_user AND matches_played=0 AND status IN('forfeited','disqualified') RETURNING id INTO admitted;
  IF admitted IS NULL THEN INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,status,checked_in_at,admission_source)
   VALUES(t.id,p_user,coalesce(p_mmr,0),'checked_in',now(),source) RETURNING id INTO admitted; END IF;
  IF source='invitation' THEN UPDATE tournament_invitations SET status='checked_in',checked_in_at=now(),updated_at=now() WHERE tournament_id=t.id AND user_id=p_user; END IF;
  UPDATE tournament_waitlist SET status='promoted',promoted_at=now() WHERE tournament_id=t.id AND user_id=p_user AND status='waiting';
  RETURN jsonb_build_object('success',true,'participantId',admitted,'invitationStatus',CASE WHEN source='invitation' THEN 'checked_in' END);
 END IF;
 SELECT position INTO next_position FROM tournament_waitlist WHERE tournament_id=t.id AND user_id=p_user AND status='waiting';
 IF next_position IS NULL THEN
  SELECT coalesce(max(position),0)+1 INTO next_position FROM tournament_waitlist WHERE tournament_id=t.id;
  INSERT INTO tournament_waitlist(tournament_id,user_id,mmr_at_join,position) VALUES(t.id,p_user,coalesce(p_mmr,0),next_position)
   ON CONFLICT(tournament_id,user_id) DO UPDATE SET status='waiting',position=EXCLUDED.position,mmr_at_join=EXCLUDED.mmr_at_join,created_at=now(),promoted_at=NULL;
 END IF;
 IF source='invitation' THEN UPDATE tournament_invitations SET status='waitlisted',checked_in_at=coalesce(checked_in_at,now()),updated_at=now() WHERE tournament_id=t.id AND user_id=p_user; END IF;
 RETURN jsonb_build_object('success',true,'waitlisted',true,'position',(SELECT count(*) FROM tournament_waitlist w WHERE tournament_id=t.id AND status='waiting' AND position<=next_position AND
  (EXISTS(SELECT 1 FROM tournament_invitations i WHERE i.tournament_id=t.id AND i.user_id=w.user_id AND i.status='waitlisted'))=(source='invitation')));
END $$;

CREATE OR REPLACE FUNCTION withdraw_tournament_invitation_entry(p_event uuid,p_user uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE;
BEGIN
 SELECT * INTO t FROM tournaments WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR t.eligibility_mode NOT IN('selected','mixed') OR t.status NOT IN('upcoming','registration') OR now()>t.registration_end OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) THEN RAISE EXCEPTION 'Tournament roster is closed'; END IF;
 -- An expired reserve may leave its queue even after invitation check-in
 -- closes. A confirmed invitation entrant retains its withdrawal deadline.
 UPDATE tournament_invitations SET status='expired',updated_at=now()
  WHERE tournament_id=t.id AND user_id=p_user AND
   (status='invited' AND now()>(t.qualification_rules->>'acceptBy')::timestamptz
    OR status IN('accepted','waitlisted') AND now()>(t.qualification_rules->>'checkInDeadline')::timestamptz);
 IF FOUND THEN
  INSERT INTO tournament_invitation_audit(tournament_id,user_id,actor_id,action,reason)
   VALUES(t.id,p_user,p_user,'expire','Invitation deadline passed before entry withdrawal');
 END IF;
 IF EXISTS(SELECT 1 FROM tournament_invitations WHERE tournament_id=t.id AND user_id=p_user AND status IN('invited','accepted','checked_in','waitlisted')) THEN
  PERFORM tournament_invitation_respond(t.id,p_user,'decline');
 ELSE
  UPDATE tournament_participants SET status='forfeited' WHERE tournament_id=t.id AND user_id=p_user AND matches_played=0;
  UPDATE tournament_waitlist SET status='withdrawn' WHERE tournament_id=t.id AND user_id=p_user AND status='waiting';
  PERFORM promote_tournament_invitation_waitlist(t.id);
 END IF;
 RETURN true;
END $$;

