-- Permanent cosmetics and privacy survive progression epoch changes.
CREATE TABLE season_profile_selections (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN('title','frame','cover')),instance_id text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,kind),
 FOREIGN KEY(user_id,instance_id) REFERENCES season_cosmetic_grants(user_id,instance_id)
);
CREATE TABLE season_profile_preferences (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 preferences jsonb NOT NULL CHECK(jsonb_typeof(preferences)='object'),updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION get_season_identity(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object(
  'selections',COALESCE((SELECT jsonb_object_agg(s.kind||'Id',s.instance_id)
    FROM season_profile_selections s JOIN season_cosmetic_grants g USING(user_id,instance_id)
    WHERE s.user_id=p_user AND g.valid AND g.kind=s.kind),'{}'::jsonb),
  'preferences',(SELECT preferences FROM season_profile_preferences WHERE user_id=p_user),
  'rewards',COALESCE((SELECT jsonb_agg(jsonb_build_object('instanceId',g.instance_id,
    'seasonId',g.season_id,'seasonNumber',s.season_number,'definition',g.definition)
    ORDER BY s.season_number DESC,g.instance_id)
    FROM season_cosmetic_grants g JOIN seasons s ON s.id=g.season_id
    WHERE g.user_id=p_user AND g.valid),'[]'::jsonb))
$$;

-- Existing XP reconciliation may discard a selection absent from its epoch's
-- grants. Restore independently owned seasonal slots at the write boundary.
CREATE FUNCTION season_preserve_profile_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE slot text;permanent jsonb;pref jsonb;
BEGIN
 SELECT jsonb_object_agg(s.kind||'Id',s.instance_id) INTO permanent
 FROM season_profile_selections s JOIN season_cosmetic_grants g USING(user_id,instance_id)
 WHERE s.user_id=NEW.user_id AND g.valid AND g.kind=s.kind;
 NEW.selections:=NEW.selections||COALESCE(permanent,'{}'::jsonb);
 FOREACH slot IN ARRAY ARRAY['titleId','frameId','coverId'] LOOP
  IF NEW.selections->>slot LIKE 'season:%' AND NOT EXISTS(
   SELECT 1 FROM season_cosmetic_grants g WHERE g.user_id=NEW.user_id
    AND g.instance_id=NEW.selections->>slot AND g.kind=replace(slot,'Id','') AND g.valid
  ) THEN NEW.selections:=jsonb_set(NEW.selections,ARRAY[slot],'null'::jsonb);END IF;
 END LOOP;
 SELECT preferences INTO pref FROM season_profile_preferences WHERE user_id=NEW.user_id;
 IF pref IS NOT NULL THEN NEW.preferences:=pref;END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_preserve_profile_identity BEFORE INSERT OR UPDATE ON progression_accounts
 FOR EACH ROW EXECUTE FUNCTION season_preserve_profile_identity();

CREATE FUNCTION season_grant_profile_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE prefs jsonb;slot text;
BEGIN
 IF NEW.valid THEN
  SELECT a.preferences INTO prefs FROM progression_accounts a JOIN progression_control c
   ON c.singleton AND c.epoch_id=a.epoch_id WHERE a.user_id=NEW.user_id;
  INSERT INTO season_profile_preferences(user_id,preferences)
   VALUES(NEW.user_id,COALESCE(prefs,'{"showPublicProgression":true,"topicProgressVisibility":"friends","achievementCollectionVisibility":"friends","celebrationsEnabled":true,"achievementNotifications":true}'::jsonb))
   ON CONFLICT(user_id) DO NOTHING;
 ELSIF TG_OP='UPDATE' AND OLD.valid THEN
  DELETE FROM season_profile_selections WHERE user_id=NEW.user_id AND instance_id=NEW.instance_id;
  slot:=NEW.kind||'Id';
  UPDATE progression_accounts SET selections=jsonb_set(selections,ARRAY[slot],'null'::jsonb)
   WHERE user_id=NEW.user_id AND selections->>slot=NEW.instance_id;
 END IF;
 -- Inventory changes participate in the existing owner revision contract,
 -- including grants to players outside the XP cohort and unequipped revokes.
 IF TG_OP='INSERT' OR NEW.valid IS DISTINCT FROM OLD.valid THEN
  INSERT INTO progression_accounts(epoch_id,user_id,enrolled,revision)
   SELECT epoch_id,NEW.user_id,false,1 FROM progression_control WHERE singleton
   ON CONFLICT(epoch_id,user_id) DO UPDATE SET revision=progression_accounts.revision+1;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_grant_profile_change AFTER INSERT OR UPDATE OF valid ON season_cosmetic_grants
 FOR EACH ROW EXECUTE FUNCTION season_grant_profile_change();

CREATE OR REPLACE FUNCTION update_progression_profile(p_user uuid,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE a progression_accounts%ROWTYPE;c progression_control%ROWTYPE;cat jsonb;sel jsonb;pref jsonb;
 k text;v jsonb;h text;old progression_mutations%ROWTYPE;response jsonb;has_permanent boolean;
BEGIN
 IF length(COALESCE(p_request->>'requestId','')) NOT BETWEEN 8 AND 100
  OR COALESCE(p_request->>'expectedRevision','') !~ '^[0-9]+$'
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_request) AS fields(k)
   WHERE fields.k NOT IN ('requestId','expectedRevision','selections','preferences')) THEN RAISE EXCEPTION 'INVALID_REQUEST';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text||':'||(p_request->>'requestId'),0));
 h:=encode(digest(p_request::text,'sha256'),'hex');
 SELECT * INTO old FROM progression_mutations WHERE actor_id=p_user AND request_id=p_request->>'requestId';
 IF FOUND THEN
  IF old.request_hash<>h OR old.operation<>'profile' THEN RAISE EXCEPTION 'REQUEST_CONFLICT';END IF;
  RETURN old.response;
 END IF;
 SELECT * INTO c FROM progression_control WHERE singleton;
 IF NOT FOUND THEN RAISE EXCEPTION 'PROGRESSION_UNAVAILABLE';END IF;
 SELECT EXISTS(SELECT 1 FROM season_cosmetic_grants WHERE user_id=p_user AND valid) INTO has_permanent;
 IF c.ui_enabled AND (c.starts_at IS NULL OR c.starts_at<=now()) THEN
  INSERT INTO progression_accounts(epoch_id,user_id,enrolled)
  SELECT c.epoch_id,p_user,true WHERE EXISTS(SELECT 1 FROM progression_accounts WHERE epoch_id=c.epoch_id AND user_id=p_user AND enrolled)
   OR (('x'||substr(encode(digest(p_user::text,'sha256'),'hex'),1,8))::bit(32)::bigint%100)<c.cohort_percent
  ON CONFLICT(epoch_id,user_id) DO UPDATE SET enrolled=progression_accounts.enrolled OR EXCLUDED.enrolled;
 END IF;
 -- Collection access does not enroll a player in XP capture or bypass its cohort.
 IF has_permanent THEN
  INSERT INTO progression_accounts(epoch_id,user_id,enrolled) VALUES(c.epoch_id,p_user,false)
   ON CONFLICT(epoch_id,user_id) DO NOTHING;
 END IF;
 SELECT * INTO a FROM progression_accounts WHERE epoch_id=c.epoch_id AND user_id=p_user FOR UPDATE;
 IF NOT FOUND OR ((NOT a.enrolled OR NOT c.ui_enabled) AND NOT has_permanent) THEN RAISE EXCEPTION 'PROGRESSION_UNAVAILABLE';END IF;
 IF a.revision<>(p_request->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'STALE_REVISION';END IF;
 SELECT catalogue INTO cat FROM progression_releases WHERE rules_version=c.rules_version AND catalogue_version=c.catalogue_version;
 sel:=a.selections;
 SELECT preferences INTO pref FROM season_profile_preferences WHERE user_id=p_user;
 pref:=COALESCE(pref,a.preferences);
 IF p_request ? 'selections' THEN
  sel:=p_request->'selections';
  IF jsonb_typeof(sel)<>'object' OR NOT sel ?& ARRAY['titleId','frameId','coverId','showcaseIds']
   OR (SELECT count(*) FROM jsonb_object_keys(sel))<>4 OR jsonb_typeof(sel->'showcaseIds')<>'array'
   OR jsonb_array_length(sel->'showcaseIds')>3
   OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(sel->'showcaseIds'))<>jsonb_array_length(sel->'showcaseIds') THEN RAISE EXCEPTION 'INVALID_SELECTION';END IF;
  FOREACH k IN ARRAY ARRAY['titleId','frameId','coverId'] LOOP
   IF jsonb_typeof(sel->k) NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_SELECTION';END IF;
   IF sel->>k IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM progression_entitlement_grants g JOIN LATERAL jsonb_array_elements(cat->'rewards') d ON d->>'id'=g.definition_id
    WHERE g.epoch_id=c.epoch_id AND g.user_id=p_user AND g.instance_id=sel->>k AND g.valid AND d->>'kind'=replace(k,'Id','')
   ) AND NOT EXISTS(SELECT 1 FROM season_cosmetic_grants g
    WHERE g.user_id=p_user AND g.instance_id=sel->>k AND g.valid AND g.kind=replace(k,'Id','')
   ) THEN RAISE EXCEPTION 'INVALID_SELECTION';END IF;
  END LOOP;
  FOR v IN SELECT value FROM jsonb_array_elements(sel->'showcaseIds') LOOP
   IF jsonb_typeof(v)<>'string' OR NOT EXISTS(SELECT 1 FROM progression_achievements
    WHERE epoch_id=c.epoch_id AND user_id=p_user AND achievement_id=v#>>'{}' AND valid) THEN RAISE EXCEPTION 'INVALID_SELECTION';END IF;
  END LOOP;
 END IF;
 IF p_request ? 'preferences' THEN
  IF jsonb_typeof(p_request->'preferences')<>'object' THEN RAISE EXCEPTION 'INVALID_PREFERENCES';END IF;
  FOR k,v IN SELECT * FROM jsonb_each(p_request->'preferences') LOOP
   IF k IN ('showPublicProgression','celebrationsEnabled','achievementNotifications') THEN
    IF jsonb_typeof(v)<>'boolean' THEN RAISE EXCEPTION 'INVALID_PREFERENCES';END IF;
   ELSIF k IN ('topicProgressVisibility','achievementCollectionVisibility') THEN
    IF COALESCE(v#>>'{}','') NOT IN ('private','friends','public') THEN RAISE EXCEPTION 'INVALID_PREFERENCES';END IF;
   ELSE RAISE EXCEPTION 'INVALID_PREFERENCES';END IF;
  END LOOP;
  pref:=pref||(p_request->'preferences');
 END IF;
 IF p_request ? 'selections' THEN
  FOREACH k IN ARRAY ARRAY['titleId','frameId','coverId'] LOOP
   DELETE FROM season_profile_selections WHERE user_id=p_user AND kind=replace(k,'Id','');
   INSERT INTO season_profile_selections(user_id,kind,instance_id)
    SELECT p_user,g.kind,g.instance_id FROM season_cosmetic_grants g
    WHERE g.user_id=p_user AND g.instance_id=sel->>k AND g.kind=replace(k,'Id','') AND g.valid;
  END LOOP;
 END IF;
 INSERT INTO season_profile_preferences(user_id,preferences) VALUES(p_user,pref)
  ON CONFLICT(user_id) DO UPDATE SET preferences=EXCLUDED.preferences,updated_at=now();
 UPDATE progression_accounts SET selections=sel,preferences=pref,revision=revision+1
  WHERE epoch_id=c.epoch_id AND user_id=p_user RETURNING * INTO a;
 response:=jsonb_build_object('success',true,'revision',a.revision,'selections',a.selections,'preferences',a.preferences);
 INSERT INTO progression_mutations(actor_id,request_id,operation,request_hash,response)
  VALUES(p_user,p_request->>'requestId','profile',h,response);
 RETURN response;
END $$;

-- Both activation and reset initiation lock ranked_reset_control before this
-- competition slot. A check outside the transaction would allow both to start.
CREATE FUNCTION season_guard_ranked_reset() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.active AND NOT OLD.active THEN
  PERFORM 1 FROM season_competition_slot WHERE id='main' FOR UPDATE;
  IF EXISTS(SELECT 1 FROM seasons WHERE schema_version=1 AND lifecycle IN('active','settling')) THEN
   RAISE EXCEPTION 'SEASON_MUST_SETTLE_BEFORE_RANKED_RESET';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_guard_ranked_reset BEFORE UPDATE OF active ON ranked_reset_control
 FOR EACH ROW EXECUTE FUNCTION season_guard_ranked_reset();
