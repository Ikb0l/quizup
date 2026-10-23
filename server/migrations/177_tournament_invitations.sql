-- Invitation entry is independent of seeding and match rating. Existing events
-- retain their admission rules. All reservation changes serialize on the event.
ALTER TABLE tournaments DROP CONSTRAINT tournaments_eligibility_mode_check;
ALTER TABLE tournaments ADD CONSTRAINT tournaments_eligibility_mode_check
 CHECK (eligibility_mode IN ('open','mmr_range','top_n','selected','mixed'));
ALTER TABLE tournament_participants ADD COLUMN admission_source text NOT NULL DEFAULT 'public'
 CHECK(admission_source IN ('public','invitation'));
CREATE TABLE tournament_invitations (
 tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id), revision integer NOT NULL DEFAULT 1,
 status text NOT NULL DEFAULT 'invited' CHECK(status IN ('invited','accepted','checked_in','waitlisted','declined','revoked','expired')),
 invited_by uuid NOT NULL, invited_at timestamptz NOT NULL DEFAULT now(),
 accepted_at timestamptz, checked_in_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tournament_id,user_id)
);
CREATE TRIGGER admin_mutation_row_audit AFTER INSERT OR UPDATE OR DELETE ON tournament_invitations FOR EACH ROW EXECUTE FUNCTION audit_admin_row_change();
CREATE INDEX tournament_invitation_player ON tournament_invitations(user_id,status);
CREATE TABLE tournament_invitation_audit (
 id bigserial PRIMARY KEY, tournament_id uuid NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
 user_id uuid NOT NULL, actor_id uuid NOT NULL, action text NOT NULL, reason text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION protect_tournament_invitation_policy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r jsonb; slots integer;
BEGIN
 IF NEW.eligibility_mode NOT IN('selected','mixed') AND (TG_OP='INSERT' OR OLD.eligibility_mode NOT IN('selected','mixed')) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM tournament_invitations WHERE tournament_id=NEW.id) AND
  ROW(NEW.eligibility_mode,NEW.qualification_rules,NEW.rating_source,NEW.rating_topic,NEW.min_mmr,NEW.max_mmr,NEW.registration_end,NEW.bracket_size)
  IS DISTINCT FROM ROW(OLD.eligibility_mode,OLD.qualification_rules,OLD.rating_source,OLD.rating_topic,OLD.min_mmr,OLD.max_mmr,OLD.registration_end,OLD.bracket_size)
 THEN RAISE EXCEPTION 'Invitation rules are fixed after invitations are sent; create a new event to change entry promises'; END IF;
 IF NEW.eligibility_mode IN ('selected','mixed') THEN
  r=NEW.qualification_rules;
  IF competition_number(r->'reservedSlots') IS NULL OR competition_number(r->'reservedSlots')<>trunc(competition_number(r->'reservedSlots')) THEN RAISE EXCEPTION 'Reserved places must be a whole number'; END IF;
  slots=(r->>'reservedSlots')::integer;
  IF slots<1 OR slots>NEW.bracket_size OR (NEW.eligibility_mode='selected' AND slots<>NEW.bracket_size)
   OR (NEW.eligibility_mode='mixed' AND slots>=NEW.bracket_size) THEN RAISE EXCEPTION 'Invalid reserved places'; END IF;
  IF nullif(r->>'acceptBy','') IS NULL OR nullif(r->>'checkInDeadline','') IS NULL
   OR (r->>'acceptBy')::timestamptz>(r->>'checkInDeadline')::timestamptz
   OR (r->>'checkInDeadline')::timestamptz>NEW.registration_end
   OR (r->>'checkInDeadline')::timestamptz>NEW.tournament_start
   OR (r->>'checkInDeadline')::timestamptz<=NEW.registration_start THEN RAISE EXCEPTION 'Invalid invitation deadlines'; END IF;
  NEW.bot_policy=coalesce(NEW.bot_policy,'{}')||'{"enabled":false,"fillOnStart":false,"replaceMissingBeforeMatch":false}'::jsonb;
  IF TG_OP='UPDATE' AND NEW.status='in_progress' AND OLD.status IN ('upcoming','registration') THEN
   IF EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=NEW.id AND p.status IN('registered','checked_in','active') AND NOT competition_account_eligible(p.user_id)) THEN RAISE EXCEPTION 'Remove ineligible entrants before starting'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_invitation_policy BEFORE INSERT OR UPDATE ON tournaments FOR EACH ROW EXECUTE FUNCTION protect_tournament_invitation_policy();

-- This fence also protects alternate admission paths and delayed waitlist jobs.
CREATE FUNCTION guard_tournament_invitation_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; slots integer; current_count integer;
BEGIN
 -- Ordinary match settlement must retain its established lock order. Only an
 -- admission or identity/source replacement in an invitation event takes a lock.
 IF TG_OP='UPDATE' AND ROW(NEW.user_id,NEW.tournament_id,NEW.admission_source) IS NOT DISTINCT FROM ROW(OLD.user_id,OLD.tournament_id,OLD.admission_source) AND NOT(OLD.status IN('forfeited','disqualified') AND NEW.status IN('registered','checked_in','active')) THEN RETURN NEW; END IF;
 SELECT * INTO t FROM tournaments WHERE id=NEW.tournament_id;
 IF t.eligibility_mode NOT IN ('selected','mixed') THEN RETURN NEW; END IF;
 SELECT * INTO t FROM tournaments WHERE id=NEW.tournament_id FOR UPDATE;
 IF t.status<>'registration' OR now() NOT BETWEEN t.registration_start AND t.registration_end
  OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) THEN RAISE EXCEPTION 'Tournament roster is closed'; END IF;
 IF NOT competition_account_eligible(NEW.user_id) OR NEW.is_bot THEN RAISE EXCEPTION 'Account is not eligible'; END IF;
 slots=(t.qualification_rules->>'reservedSlots')::integer;
 IF NEW.admission_source='invitation' THEN
  IF now()>(t.qualification_rules->>'checkInDeadline')::timestamptz OR NOT EXISTS(SELECT 1 FROM tournament_invitations WHERE tournament_id=t.id AND user_id=NEW.user_id AND status IN('accepted','waitlisted','checked_in')) THEN RAISE EXCEPTION 'Accepted invitation required'; END IF;
 ELSE
  IF t.eligibility_mode='selected' OR NEW.mmr_at_registration IS NULL OR NEW.mmr_at_registration NOT BETWEEN t.min_mmr AND t.max_mmr THEN RAISE EXCEPTION 'Invitation or public rating eligibility required'; END IF;
  slots=t.bracket_size-slots;
 END IF;
 SELECT count(*) INTO current_count FROM tournament_participants WHERE tournament_id=t.id AND admission_source=NEW.admission_source AND status IN('registered','checked_in','active','eliminated','winner') AND id<>NEW.id;
 IF current_count>=slots THEN RAISE EXCEPTION 'No places available in this entry group'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_invitation_entry BEFORE INSERT OR UPDATE ON tournament_participants FOR EACH ROW EXECUTE FUNCTION guard_tournament_invitation_entry();

CREATE FUNCTION tournament_invitation_register(p_event uuid,p_user uuid,p_mmr integer) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; invitation tournament_invitations%ROWTYPE; source text='public'; slots integer; admitted uuid; next_position integer; rating jsonb;
BEGIN
 SELECT * INTO t FROM tournaments WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR t.eligibility_mode NOT IN('selected','mixed') THEN RAISE EXCEPTION 'Invitation event required'; END IF;
 IF t.status<>'registration' OR now() NOT BETWEEN t.registration_start AND t.registration_end OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) THEN RAISE EXCEPTION 'Tournament roster is closed'; END IF;
 IF NOT competition_account_eligible(p_user) THEN RAISE EXCEPTION 'Account is not eligible'; END IF;
 SELECT CASE WHEN t.rating_source='topic' THEN value->t.rating_topic ELSE value END INTO rating FROM storage WHERE user_id=p_user AND collection='player_data' AND key=CASE WHEN t.rating_source='topic' THEN 'category_mmr' ELSE 'global_mmr' END;
 p_mmr=CASE WHEN competition_number(rating->'mmr') BETWEEN 0 AND 10000 AND competition_number(rating->'mmr')=trunc(competition_number(rating->'mmr')) THEN competition_number(rating->'mmr')::integer END;
 SELECT * INTO invitation FROM tournament_invitations WHERE tournament_id=t.id AND user_id=p_user;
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

CREATE FUNCTION promote_tournament_invitation_waitlist(p_event uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; w record; result jsonb;
BEGIN
 SELECT * INTO t FROM tournaments WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR t.eligibility_mode NOT IN('selected','mixed') OR t.status<>'registration' OR now()>t.registration_end OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) THEN RETURN; END IF;
 FOR w IN SELECT * FROM tournament_waitlist WHERE tournament_id=t.id AND status='waiting' ORDER BY position,created_at,id LOOP
  IF NOT competition_account_eligible(w.user_id) OR (EXISTS(SELECT 1 FROM tournament_invitations i WHERE i.tournament_id=t.id AND i.user_id=w.user_id AND i.status='waitlisted') AND now()>(t.qualification_rules->>'checkInDeadline')::timestamptz) THEN
   UPDATE tournament_waitlist SET status='expired' WHERE id=w.id; CONTINUE;
  END IF;
  BEGIN
   result=tournament_invitation_register(t.id,w.user_id,w.mmr_at_join);
   IF result->>'participantId' IS NOT NULL THEN
    INSERT INTO notifications(user_id,type,title,body,data,action_url) VALUES(w.user_id,'system','Tournament place confirmed',t.name||': a place is now available. Your check-in is confirmed.',jsonb_build_object('tournamentId',t.id,'invitationEvent','promoted'),'/tournaments/'||t.id);
   END IF;
  EXCEPTION WHEN raise_exception THEN
   IF SQLERRM IN ('Account is not eligible','Rating outside tournament range','Invitation check-in has closed','Accept your invitation before checking in') THEN
    UPDATE tournament_waitlist SET status='expired' WHERE id=w.id;
   ELSE RAISE; END IF;
  END;
 END LOOP;
END $$;

CREATE FUNCTION tournament_invitation_respond(p_event uuid,p_user uuid,p_action text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; i tournament_invitations%ROWTYPE;
BEGIN
 SELECT * INTO t FROM tournaments WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR t.eligibility_mode NOT IN('selected','mixed') OR t.status NOT IN('upcoming','registration') OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) THEN RAISE EXCEPTION 'Tournament roster is closed'; END IF;
 SELECT * INTO i FROM tournament_invitations WHERE tournament_id=t.id AND user_id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found'; END IF;
 IF p_action='accept' THEN
  IF NOT competition_account_eligible(p_user) THEN RAISE EXCEPTION 'Account is not eligible'; END IF;
  IF i.status IN('accepted','checked_in','waitlisted') THEN RETURN jsonb_build_object('success',true,'status',i.status); END IF;
  IF i.status<>'invited' OR now()>(t.qualification_rules->>'acceptBy')::timestamptz THEN RAISE EXCEPTION 'Invitation is no longer available'; END IF;
  UPDATE tournament_invitations SET status='accepted',accepted_at=now(),updated_at=now() WHERE tournament_id=t.id AND user_id=p_user;
 ELSIF p_action='decline' THEN
  IF i.status IN('declined','revoked','expired') THEN RETURN jsonb_build_object('success',true,'status',i.status); END IF;
  IF now()>(t.qualification_rules->>'checkInDeadline')::timestamptz THEN RAISE EXCEPTION 'Invitation withdrawal is closed'; END IF;
  UPDATE tournament_invitations SET status='declined',updated_at=now() WHERE tournament_id=t.id AND user_id=p_user;
  UPDATE tournament_participants SET status='forfeited' WHERE tournament_id=t.id AND user_id=p_user AND matches_played=0;
  UPDATE tournament_waitlist SET status='withdrawn' WHERE tournament_id=t.id AND user_id=p_user AND status='waiting';
  PERFORM promote_tournament_invitation_waitlist(t.id);
 ELSE RAISE EXCEPTION 'Invalid invitation action'; END IF;
 INSERT INTO tournament_invitation_audit(tournament_id,user_id,actor_id,action) VALUES(t.id,p_user,p_user,p_action);
 RETURN jsonb_build_object('success',true,'status',CASE p_action WHEN 'accept' THEN 'accepted' ELSE 'declined' END);
END $$;

CREATE FUNCTION admin_tournament_invite(p_event uuid,p_actor uuid,p_users uuid[],p_action text,p_reason text DEFAULT '') RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE; player uuid; previous text; changed integer=0;
BEGIN
 SELECT * INTO t FROM tournaments WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR t.eligibility_mode NOT IN('selected','mixed') OR t.status NOT IN('upcoming','registration') OR now()>(t.qualification_rules->>'acceptBy')::timestamptz OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) THEN RAISE EXCEPTION 'Tournament invitation roster is closed'; END IF;
 IF t.qualification_rules->>'source'='season_final' THEN RAISE EXCEPTION 'Season final roster is managed by its championship'; END IF;
 IF p_action NOT IN('invite','revoke') OR cardinality(p_users) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'Select between 1 and 200 players'; END IF;
 IF p_action='revoke' AND length(trim(p_reason))<3 THEN RAISE EXCEPTION 'A reason is required to revoke an invitation'; END IF;
 FOR player IN SELECT DISTINCT unnest(p_users) LOOP
  SELECT status INTO previous FROM tournament_invitations WHERE tournament_id=t.id AND user_id=player;
  IF p_action='invite' THEN
   IF NOT competition_account_eligible(player) THEN RAISE EXCEPTION 'Selected account is not eligible: %',player; END IF;
   IF previous IN('invited','accepted','checked_in','waitlisted') THEN CONTINUE; END IF;
   IF EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=t.id AND user_id=player AND status IN('registered','checked_in','active')) THEN RAISE EXCEPTION 'Player is already registered through public entry'; END IF;
   INSERT INTO tournament_invitations(tournament_id,user_id,invited_by) VALUES(t.id,player,p_actor)
    ON CONFLICT(tournament_id,user_id) DO UPDATE SET revision=tournament_invitations.revision+1,status='invited',invited_by=p_actor,invited_at=now(),accepted_at=NULL,checked_in_at=NULL,updated_at=now();
   UPDATE tournament_waitlist SET status='withdrawn' WHERE tournament_id=t.id AND user_id=player AND status='waiting';
   INSERT INTO notifications(user_id,type,title,body,data,action_url) VALUES(player,'system','Tournament invitation',t.name||': accept your invitation, then check in before the deadline.',jsonb_build_object('tournamentId',t.id,'invitationEvent','invited'),'/tournaments/'||t.id);
  ELSE
   IF previous IS NULL OR previous IN('revoked','expired','declined') THEN CONTINUE; END IF;
   UPDATE tournament_invitations SET status='revoked',updated_at=now() WHERE tournament_id=t.id AND user_id=player;
   UPDATE tournament_participants SET status='forfeited' WHERE tournament_id=t.id AND user_id=player AND matches_played=0;
   UPDATE tournament_waitlist SET status='withdrawn' WHERE tournament_id=t.id AND user_id=player AND status='waiting';
   INSERT INTO notifications(user_id,type,title,body,data,action_url) VALUES(player,'system','Tournament invitation updated',t.name||': the organizer withdrew your invitation. '||left(p_reason,300),jsonb_build_object('tournamentId',t.id,'invitationEvent','revoked'),'/tournaments/'||t.id);
  END IF;
  INSERT INTO tournament_invitation_audit(tournament_id,user_id,actor_id,action,reason) VALUES(t.id,player,p_actor,p_action,left(p_reason,500));
  changed=changed+1;
 END LOOP;
 IF p_action='revoke' THEN PERFORM promote_tournament_invitation_waitlist(t.id); END IF;
 RETURN jsonb_build_object('success',true,'changed',changed);
END $$;

-- Preserve the existing public-mode promotion behavior, dispatching only new
-- modes to their reservation-aware path. No old migration is modified.
DO $$ DECLARE definition text; BEGIN
 SELECT pg_get_functiondef('promote_first_waitlisted()'::regprocedure) INTO definition;
 IF strpos(definition,'IF NOT FOUND OR t.status NOT IN')=0 THEN RAISE EXCEPTION 'Unrecognized waitlist promotion function'; END IF;
 definition=replace(definition,'IF NOT FOUND OR t.status NOT IN',E'IF t.eligibility_mode IN (''selected'',''mixed'') THEN PERFORM promote_tournament_invitation_waitlist(t.id); RETURN OLD; END IF;\n  IF NOT FOUND OR t.status NOT IN');
 EXECUTE definition;
END $$;

CREATE FUNCTION withdraw_tournament_invitation_entry(p_event uuid,p_user uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE t tournaments%ROWTYPE;
BEGIN
 SELECT * INTO t FROM tournaments WHERE id=p_event FOR UPDATE;
 IF NOT FOUND OR t.eligibility_mode NOT IN('selected','mixed') OR t.status NOT IN('upcoming','registration') OR now()>t.registration_end OR EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) THEN RAISE EXCEPTION 'Tournament roster is closed'; END IF;
 IF EXISTS(SELECT 1 FROM tournament_invitations WHERE tournament_id=t.id AND user_id=p_user AND status IN('invited','accepted','checked_in','waitlisted')) THEN
  PERFORM tournament_invitation_respond(t.id,p_user,'decline');
 ELSE
  UPDATE tournament_participants SET status='forfeited' WHERE tournament_id=t.id AND user_id=p_user AND matches_played=0;
  UPDATE tournament_waitlist SET status='withdrawn' WHERE tournament_id=t.id AND user_id=p_user AND status='waiting';
  PERFORM promote_tournament_invitation_waitlist(t.id);
 END IF;
 RETURN true;
END $$;

-- A stale roster page must not withdraw a newly issued invitation to the same
-- account. Validate its issue revision under the same event lock as mutation.
CREATE FUNCTION admin_tournament_revoke(p_event uuid,p_actor uuid,p_user uuid,p_revision integer,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM tournaments WHERE id=p_event FOR UPDATE;
 IF p_revision IS NULL OR NOT EXISTS(SELECT 1 FROM tournament_invitations WHERE tournament_id=p_event AND user_id=p_user AND revision=p_revision) THEN RAISE EXCEPTION 'Invitation changed; refresh the roster before withdrawing it'; END IF;
 RETURN admin_tournament_invite(p_event,p_actor,ARRAY[p_user],'revoke',p_reason);
END $$;

