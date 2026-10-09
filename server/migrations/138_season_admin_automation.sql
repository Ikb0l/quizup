-- Reviewed setup and recurrence compose the existing lifecycle in one transaction.
-- No service switches or existing competition contracts are changed by this migration.
CREATE TABLE season_reward_themes (
 id text PRIMARY KEY, position integer NOT NULL UNIQUE, name jsonb NOT NULL, items jsonb NOT NULL
);

CREATE TABLE season_series (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), revision bigint NOT NULL DEFAULT 1,
 created_by uuid NOT NULL, first_season_id uuid NOT NULL UNIQUE REFERENCES seasons(id),
 last_season_id uuid NOT NULL REFERENCES seasons(id), pending_season_id uuid REFERENCES seasons(id),
 anchor_start timestamptz NOT NULL, timezone text NOT NULL, next_index integer NOT NULL DEFAULT 1,
 rules_template jsonb NOT NULL, final_template jsonb, reward_mode text NOT NULL CHECK(reward_mode IN('automatic','theme','custom')),
 theme_id text REFERENCES season_reward_themes(id), paused boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'waiting' CHECK(status IN('waiting','preparing','blocked','paused')),
 reason text, next_attempt_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX season_series_due ON season_series(next_attempt_at) WHERE NOT paused;
CREATE TABLE season_workflows (
 season_id uuid PRIMARY KEY REFERENCES seasons(id), reward_mode text NOT NULL CHECK(reward_mode IN('automatic','theme','custom')),
 theme_id text REFERENCES season_reward_themes(id), recurring boolean NOT NULL DEFAULT false,
 final_config jsonb, final_revision bigint NOT NULL DEFAULT 0, series_id uuid REFERENCES season_series(id),
 generated_revision bigint, reviewed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE season_workflow_reviews (
 id uuid PRIMARY KEY REFERENCES season_previews(id) ON DELETE CASCADE, season_id uuid NOT NULL REFERENCES seasons(id),
 revision bigint NOT NULL, final_revision bigint NOT NULL, setup_hash text NOT NULL, final_dependency_hash text NOT NULL,
 validation jsonb NOT NULL, expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX season_workflow_reviews_latest ON season_workflow_reviews(season_id,created_at DESC);
CREATE TABLE season_workflow_mutations (
 operation_id uuid PRIMARY KEY, actor_id uuid NOT NULL, request_hash text NOT NULL, action text NOT NULL,
 response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER season_workflow_mutation_immutable BEFORE UPDATE OR DELETE ON season_workflow_mutations FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TABLE season_series_audit (
 id bigserial PRIMARY KEY, series_id uuid NOT NULL REFERENCES season_series(id), operation_id uuid NOT NULL,
 actor_id uuid NOT NULL, action text NOT NULL, before_data jsonb, after_data jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER season_series_audit_immutable BEFORE UPDATE OR DELETE ON season_series_audit FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TABLE season_final_bank_preferences (
 topic_id uuid PRIMARY KEY REFERENCES categories(id), bank_key text NOT NULL REFERENCES categories(category_key),
 updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION season_calendar_start(p_anchor timestamptz,p_zone text,p_index integer) RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT ((p_anchor AT TIME ZONE p_zone)+make_interval(months=>p_index)) AT TIME ZONE p_zone
$$;
CREATE FUNCTION season_calendar_end(p_anchor timestamptz,p_zone text,p_index integer) RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT (((p_anchor AT TIME ZONE p_zone)+make_interval(months=>p_index+1))-interval '1 day') AT TIME ZONE p_zone
$$;

CREATE FUNCTION season_theme_rules(p_rules jsonb,p_theme text) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE item jsonb; rewards jsonb='[]'; rules jsonb='[]'; rr jsonb; games integer; opponents integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM season_reward_themes WHERE id=p_theme) THEN RAISE EXCEPTION 'SEASON_UNKNOWN_REWARD_THEME';END IF;
 FOR item IN SELECT value FROM season_reward_themes t CROSS JOIN LATERAL jsonb_array_elements(t.items) WHERE t.id=p_theme LOOP
  rewards=rewards||jsonb_build_array(item-'tier');
  rr=jsonb_build_object('id',item->>'id'||'_rule','family',item->>'id','rewardId',item->>'id');
  IF item->>'tier'='luminary' OR item->>'id' LIKE '%\_crest' OR item->>'id' LIKE '%\_realm' THEN
   rr=rr||jsonb_build_object('basis','placement','maximumPlace',CASE WHEN item->>'kind'='frame' THEN 10 ELSE 3 END);
  ELSE
   games=least((p_rules#>>'{qualification,games}')::integer,CASE WHEN item->>'tier'='scholar' THEN (p_rules#>>'{qualification,games}')::integer WHEN item->>'kind'='title' THEN 5 WHEN item->>'kind'='frame' THEN 10 ELSE (p_rules#>>'{qualification,games}')::integer END);
   opponents=least(games,(p_rules#>>'{qualification,opponents}')::integer,CASE WHEN item->>'tier'='scholar' THEN (p_rules#>>'{qualification,opponents}')::integer WHEN item->>'kind'='title' THEN 2 WHEN item->>'kind'='frame' THEN 3 ELSE (p_rules#>>'{qualification,opponents}')::integer END);
   rr=rr||jsonb_build_object('basis','participation','minimumGames',games,'minimumOpponents',opponents);
  END IF;
  rules=rules||jsonb_build_array(rr);
 END LOOP;
 RETURN p_rules||jsonb_build_object('rewards',rewards,'rewardRules',rules);
END $$;

CREATE FUNCTION season_next_theme() RETURNS text LANGUAGE sql STABLE AS $$
 -- The competition slot serializes assignment. Existing manually selected catalogue
 -- items also count, including drafts; cancelled competitions release their reservation.
 SELECT t.id FROM season_reward_themes t LEFT JOIN LATERAL (
  SELECT max(s.season_number) last_use FROM seasons s
  WHERE s.schema_version=1 AND s.lifecycle<>'cancelled' AND EXISTS(
   SELECT 1 FROM jsonb_array_elements(season_rules(s.id)->'rewards') r
   JOIN jsonb_array_elements(t.items) item ON item->>'id'=r->>'id')
 ) used ON true ORDER BY used.last_use NULLS FIRST,t.position LIMIT 1
$$;

CREATE FUNCTION season_final_dependencies(p_config jsonb) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT season_hash(jsonb_build_object('config',p_config,'bank',CASE WHEN p_config->>'delivery'='online' THEN (
  SELECT jsonb_build_object('id',c.id,'active',c.is_active,'private',tournament_category_private(c.category_key),
   'revision',coalesce(b.revision,0),'children',(SELECT count(*) FROM categories child WHERE child.parent_id=c.id AND child.is_active))
  FROM categories c LEFT JOIN question_bank_revisions b ON b.category=c.category_key WHERE c.category_key=p_config#>>'{online,topicKey}') END))
$$;

CREATE FUNCTION season_setup_hash(p_season uuid) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT season_hash(jsonb_build_object('rules',season_rules(p_season),'rewardMode',w.reward_mode,'themeId',w.theme_id,
  'recurring',w.recurring,'finalConfig',w.final_config,'finalRevision',w.final_revision)) FROM season_workflows w WHERE season_id=p_season
$$;

CREATE FUNCTION season_workflow_validation(p_season uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE w season_workflows%ROWTYPE;r jsonb; v jsonb; issues jsonb; f jsonb; err text;
BEGIN
 SELECT * INTO w FROM season_workflows WHERE season_id=p_season;
 r=season_rules(p_season);v=season_validation(r,p_season);issues=v->'issues';f=w.final_config;
 IF w.recurring AND (r->>'endsAtMs')::bigint<>season_ms(season_calendar_end(to_timestamp((r->>'startsAtMs')::bigint/1000.0),r->>'timezone',0)) THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','monthly_dates','path','endsAtMs','severity','blocking','message','Monthly seasons end one local day before the next calendar start. Apply the monthly dates before reviewing.'));
 END IF;
 IF w.recurring AND f IS NOT NULL AND (coalesce(f->>'delivery','in_person')<>'online' OR jsonb_array_length(f->'prizes')>0) THEN
  issues=issues||jsonb_build_array(jsonb_build_object('code','recurrence_manual_event','path','recurring','severity','blocking','message','Recurring seasons support online finals without physical prize commitments. Schedule in-person events and physical prizes individually.'));
 END IF;
 IF f IS NOT NULL THEN
  BEGIN
   PERFORM season_championship_validate_config(f);
   IF (r->>'endsAtMs')::bigint>=(f->>'rsvpDeadlineMs')::bigint OR season_ms(clock_timestamp())>=(f->>'rsvpDeadlineMs')::bigint
    OR trim(f#>>'{title,en}')='' OR trim(f#>>'{title,uz}')='' OR trim(f#>>'{rules,en}')='' OR trim(f#>>'{rules,uz}')=''
    OR(coalesce(f->>'delivery','in_person')='in_person' AND(trim(f#>>'{venue,en}')='' OR trim(f#>>'{venue,uz}')='')) THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_READY';END IF;
   IF f->>'delivery'='online' THEN
    IF (f->>'rsvpDeadlineMs')::bigint<(r->>'endsAtMs')::bigint+(r->>'maxMatchDurationMs')::bigint+3600000
     OR (f->>'eventStartsAtMs')::bigint-(f->>'rsvpDeadlineMs')::bigint<60000 THEN RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_SCHEDULE_TOO_SHORT';END IF;
    PERFORM season_online_championship_ready(p_season,f);
   END IF;
  EXCEPTION WHEN raise_exception THEN
   GET STACKED DIAGNOSTICS err=MESSAGE_TEXT;
   issues=issues||jsonb_build_array(jsonb_build_object('code',split_part(err,':',1),'path','finalConfig','severity','blocking','message',
    CASE WHEN err LIKE '%PRIVATE_LEAF%' THEN 'Choose an active tournament-only question bank for the final.'
     WHEN err LIKE '%CONTENT_UNAVAILABLE%' THEN 'The final question bank needs enough distinct playable questions, including 15 for overtime.'
     WHEN err LIKE '%SCHEDULE_TOO_SHORT%' THEN 'Allow settlement and at least one hour for invitations, then one minute before the final starts.'
     ELSE 'Complete the final title, rules, venue and dates before scheduling.' END));
  END;
 END IF;
 RETURN v||jsonb_build_object('issues',issues,'valid',NOT EXISTS(SELECT 1 FROM jsonb_array_elements(issues) i WHERE i->>'severity'='blocking'));
END $$;

CREATE FUNCTION season_series_json(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',id,'revision',revision,'paused',paused,'status',status,'reason',reason,'lastSeasonId',last_season_id,
  'pendingSeasonId',pending_season_id,'nextStartsAtMs',season_ms(season_calendar_start(anchor_start,timezone,next_index)),
  'nextEndsAtMs',season_ms(season_calendar_end(anchor_start,timezone,next_index)),'timezone',timezone,'nextAttemptAtMs',season_ms(next_attempt_at))
 FROM season_series WHERE id=p_id
$$;

CREATE FUNCTION season_workflow_detail(p_season uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE w season_workflows%ROWTYPE;c season_championships%ROWTYPE;review jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM seasons WHERE id=p_season AND schema_version=1) THEN RAISE EXCEPTION 'SEASON_NOT_FOUND';END IF;
 SELECT * INTO w FROM season_workflows WHERE season_id=p_season;
 SELECT * INTO c FROM season_championships WHERE season_id=p_season;
 SELECT jsonb_build_object('id',id,'revision',revision,'finalRevision',final_revision,'validation',validation,'expiresAtMs',season_ms(expires_at)) INTO review
  FROM season_workflow_reviews WHERE season_id=p_season ORDER BY created_at DESC LIMIT 1;
 RETURN jsonb_build_object('detail',season_admin_detail(p_season),'rewardMode',coalesce(w.reward_mode,'custom'),'themeId',w.theme_id,
  'recurring',coalesce(w.recurring,false),'finalConfig',CASE WHEN w.season_id IS NULL OR c.state='draft' AND c.revision<>w.final_revision THEN c.config ELSE w.final_config END,
  'finalRevision',coalesce(c.revision,0),'review',review,'series',season_series_json(w.series_id));
END $$;

CREATE FUNCTION season_workflow_review(p_actor uuid,p_operation uuid,p_body jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE saved season_workflow_mutations%ROWTYPE;w season_workflows%ROWTYPE;c season_championships%ROWTYPE;
 sid uuid=nullif(p_body->>'seasonId','')::uuid;r jsonb=p_body->'rules';theme text;mode text=p_body->>'rewardMode';
 f jsonb=nullif(p_body->'finalConfig','null'::jsonb);rev bigint;v jsonb;pid uuid=gen_random_uuid();preview jsonb;response jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('season-workflow:'||p_operation::text,0));
 SELECT * INTO saved FROM season_workflow_mutations WHERE operation_id=p_operation;
 IF FOUND THEN
  IF saved.actor_id<>p_actor OR saved.request_hash<>p_hash OR saved.action<>'review' THEN RAISE EXCEPTION 'SEASON_OPERATION_CONFLICT';END IF;
  RETURN saved.response;
 END IF;
 -- Match publication lock order, before selecting or creating a season.
 PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;
 PERFORM pg_advisory_xact_lock(731922041);
 PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;
 IF mode IS NULL OR mode NOT IN('automatic','theme','custom') OR jsonb_typeof(p_body->'recurring') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'SEASON_INVALID_SETUP';END IF;
 IF sid IS NOT NULL THEN
  PERFORM id FROM seasons WHERE id=sid FOR UPDATE;
  SELECT * INTO w FROM season_workflows WHERE season_id=sid;
  PERFORM pg_advisory_xact_lock(hashtextextended('championship-season:'||sid::text,0));
  SELECT * INTO c FROM season_championships WHERE season_id=sid FOR UPDATE;
 END IF;
 IF coalesce(c.revision,0)<>(p_body->>'expectedFinalRevision')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
 IF c.id IS NOT NULL AND (c.state<>'draft' OR f IS NULL) THEN RAISE EXCEPTION 'SEASON_EXISTING_FINAL_REQUIRES_ADVANCED';END IF;
 IF f IS NOT NULL THEN PERFORM season_championship_validate_config(f);END IF;
 IF mode='automatic' THEN theme=CASE WHEN w.reward_mode='automatic' THEN w.theme_id END;theme=coalesce(theme,season_next_theme());
 ELSIF mode='theme' THEN theme=p_body->>'themeId';END IF;
 IF mode<>'custom' THEN r=season_theme_rules(r,theme);END IF;
 sid=season_save_draft(p_actor,gen_random_uuid(),sid,(p_body->>'expectedRevision')::bigint,r,p_hash);
 SELECT revision INTO rev FROM seasons WHERE id=sid;
 INSERT INTO season_workflows(season_id,reward_mode,theme_id,recurring,final_config,final_revision)
 VALUES(sid,mode,theme,(p_body->>'recurring')::boolean,f,coalesce(c.revision,0))
 ON CONFLICT(season_id) DO UPDATE SET reward_mode=EXCLUDED.reward_mode,theme_id=EXCLUDED.theme_id,recurring=EXCLUDED.recurring,
  final_config=EXCLUDED.final_config,final_revision=EXCLUDED.final_revision,reviewed_at=clock_timestamp();
 v=season_workflow_validation(sid);
 preview=jsonb_build_object('seasonId',sid,'revision',rev,'rules',r,'validation',v,'previewId',pid,'generatedAtMs',season_ms(clock_timestamp()),
  'expiresAtMs',season_ms(clock_timestamp()+interval '15 minutes'),'sample',jsonb_build_object('accounts',(SELECT count(*) FROM users WHERE season_account_eligible(id)),
   'activeAccounts',(SELECT count(DISTINCT user_id) FROM storage WHERE collection='presence' AND key='online' AND update_time>now()-interval '30 days' AND season_account_eligible(user_id)),
   'windowDays',30,'estimate',true),'seeds','[]'::jsonb,'scenarios','[]'::jsonb);
 INSERT INTO season_previews(id,season_id,revision,rules_hash,dependency_hash,document) VALUES(pid,sid,rev,v->>'rulesHash',v->>'dependencyHash',preview);
 INSERT INTO season_workflow_reviews(id,season_id,revision,final_revision,setup_hash,final_dependency_hash,validation)
 VALUES(pid,sid,rev,coalesce(c.revision,0),season_setup_hash(sid),season_final_dependencies(f),v);
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,after_data)
 VALUES(sid,p_operation,p_actor,'setup_review','Saved competition setup for review',jsonb_build_object('rewardMode',mode,'themeId',theme,'recurring',(p_body->>'recurring')::boolean,'finalConfig',f,'previewId',pid));
 response=season_workflow_detail(sid);
 INSERT INTO season_workflow_mutations(operation_id,actor_id,request_hash,action,response) VALUES(p_operation,p_actor,p_hash,'review',response);
 RETURN response;
END $$;

CREATE FUNCTION season_workflow_publish(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_review uuid,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE saved season_workflow_mutations%ROWTYPE;w season_workflows%ROWTYPE;c season_championships%ROWTYPE;p season_workflow_reviews%ROWTYPE;
 v jsonb;r jsonb;response jsonb;series uuid;finalrev bigint;topic uuid;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('season-workflow:'||p_operation::text,0));
 SELECT * INTO saved FROM season_workflow_mutations WHERE operation_id=p_operation;
 IF FOUND THEN
  IF saved.actor_id<>p_actor OR saved.request_hash<>p_hash OR saved.action<>'publish' THEN RAISE EXCEPTION 'SEASON_OPERATION_CONFLICT';END IF;
  RETURN saved.response;
 END IF;
 PERFORM singleton FROM ranked_reset_control WHERE singleton FOR UPDATE;
 PERFORM pg_advisory_xact_lock(731922041);
 PERFORM id FROM season_competition_slot WHERE id='main' FOR UPDATE;
 PERFORM id FROM seasons WHERE id=p_season AND revision=p_expected AND lifecycle='draft' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_REVISION_CONFLICT';END IF;
 SELECT * INTO w FROM season_workflows WHERE season_id=p_season FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended('championship-season:'||p_season::text,0));
 SELECT * INTO c FROM season_championships WHERE season_id=p_season FOR UPDATE;
 SELECT * INTO p FROM season_workflow_reviews WHERE id=p_review AND season_id=p_season AND revision=p_expected AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'SEASON_PREVIEW_EXPIRED';END IF;
 -- A concurrent bank edit must commit after this reviewed publication.
 IF w.final_config->>'delivery'='online' THEN
  PERFORM category FROM question_bank_revisions WHERE category=w.final_config#>>'{online,topicKey}' FOR SHARE;
 END IF;
 IF coalesce(c.revision,0)<>p.final_revision OR season_setup_hash(p_season) IS DISTINCT FROM p.setup_hash
  OR season_final_dependencies(w.final_config) IS DISTINCT FROM p.final_dependency_hash THEN RAISE EXCEPTION 'SEASON_REVIEW_CHANGED';END IF;
 v=season_workflow_validation(p_season);
 IF NOT (v->>'valid')::boolean THEN RAISE EXCEPTION 'SEASON_PUBLICATION_BLOCKED: %',v;END IF;
 PERFORM season_publish(p_actor,gen_random_uuid(),p_season,p_expected,p_review,p_hash);
 IF w.final_config IS NOT NULL THEN
  PERFORM season_championship_mutate(p_actor,gen_random_uuid(),p_season,coalesce(c.revision,0),'save',jsonb_build_object('config',w.final_config,'reason','Save reviewed final with season'),p_hash);
  SELECT revision INTO finalrev FROM season_championships WHERE season_id=p_season;
  PERFORM season_championship_mutate(p_actor,gen_random_uuid(),p_season,finalrev,'publish',jsonb_build_object('reason','Schedule reviewed season and final together'),p_hash);
  IF w.final_config->>'delivery'='online' AND jsonb_array_length(season_rules(p_season)->'topics')=1 THEN
   topic=(season_rules(p_season)#>>'{topics,0,id}')::uuid;
   INSERT INTO season_final_bank_preferences(topic_id,bank_key,updated_by) VALUES(topic,w.final_config#>>'{online,topicKey}',p_actor)
   ON CONFLICT(topic_id) DO UPDATE SET bank_key=EXCLUDED.bank_key,updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp();
  END IF;
 END IF;
 IF w.recurring AND w.series_id IS NULL THEN
  r=season_rules(p_season);
  INSERT INTO season_series(created_by,first_season_id,last_season_id,anchor_start,timezone,rules_template,final_template,reward_mode,theme_id)
  VALUES(p_actor,p_season,p_season,to_timestamp((r->>'startsAtMs')::bigint/1000.0),r->>'timezone',r,w.final_config,w.reward_mode,w.theme_id) RETURNING id INTO series;
  UPDATE season_workflows SET series_id=series WHERE season_id=p_season;
  INSERT INTO season_series_audit(series_id,operation_id,actor_id,action,after_data) VALUES(series,p_operation,p_actor,'approve_monthly',season_series_json(series));
 END IF;
 INSERT INTO season_audit(season_id,operation_id,actor_id,action,reason,after_data)
 VALUES(p_season,p_operation,p_actor,'setup_schedule','Scheduled the reviewed competition',jsonb_build_object('previewId',p_review,'seriesId',coalesce(series,w.series_id)));
 response=season_workflow_detail(p_season);
 INSERT INTO season_workflow_mutations(operation_id,actor_id,request_hash,action,response) VALUES(p_operation,p_actor,p_hash,'publish',response);
 RETURN response;
END $$;

-- Installed asset definitions, frozen at this migration.
INSERT INTO season_reward_themes(id,position,name,items) VALUES
('solar',0,'{"en":"Solar Academy","uz":"Quyosh akademiyasi"}'::jsonb,'[{"id":"season_solar_title","version":1,"kind":"title","name":{"en":"Dawn Chaser","uz":"Tong izlovchisi"},"description":{"en":"Dawn Chaser — a permanent Solar Academy apprentice season title and emblem.","uz":"Tong izlovchisi — Quyosh akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_solar_title.svg","tier":"apprentice"},{"id":"season_solar_frame","version":1,"kind":"frame","name":{"en":"Sunwheel","uz":"Quyosh halqasi"},"description":{"en":"Sunwheel — a permanent Solar Academy season avatar frame.","uz":"Quyosh halqasi — Quyosh akademiyasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_solar_frame.svg","tier":null},{"id":"season_solar_crest","version":1,"kind":"frame","name":{"en":"Phoenix Halo","uz":"Qaqnus toji"},"description":{"en":"Phoenix Halo — a permanent Solar Academy season avatar frame.","uz":"Qaqnus toji — Quyosh akademiyasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_solar_crest.svg","tier":null},{"id":"season_solar_vista","version":1,"kind":"cover","name":{"en":"Sunrise Circuit","uz":"Tong yo‘li"},"description":{"en":"Sunrise Circuit — a permanent Solar Academy season profile cover.","uz":"Tong yo‘li — Quyosh akademiyasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_solar_vista.svg","tier":null},{"id":"season_solar_realm","version":1,"kind":"cover","name":{"en":"Golden Hour","uz":"Oltin lahza"},"description":{"en":"Golden Hour — a permanent Solar Academy season profile cover.","uz":"Oltin lahza — Quyosh akademiyasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_solar_realm.svg","tier":null},{"id":"season_solar_scholar","version":1,"kind":"title","name":{"en":"Radiant Scribe","uz":"Nurli kotib"},"description":{"en":"Radiant Scribe — a permanent Solar Academy scholar season title and emblem.","uz":"Nurli kotib — Quyosh akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_solar_scholar.svg","tier":"scholar"},{"id":"season_solar_luminary","version":1,"kind":"title","name":{"en":"Solar Luminary","uz":"Quyosh dahosi"},"description":{"en":"Solar Luminary — a permanent Solar Academy luminary season title and emblem.","uz":"Quyosh dahosi — Quyosh akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_solar_luminary.svg","tier":"luminary"}]'::jsonb),
('atlas',1,'{"en":"Atlas Guild","uz":"Atlas gildiyasi"}'::jsonb,'[{"id":"season_atlas_title","version":1,"kind":"title","name":{"en":"World Seeker","uz":"Dunyo izlovchisi"},"description":{"en":"World Seeker — a permanent Atlas Guild apprentice season title and emblem.","uz":"Dunyo izlovchisi — Atlas gildiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_atlas_title.svg","tier":"apprentice"},{"id":"season_atlas_frame","version":1,"kind":"frame","name":{"en":"Compass Rose","uz":"Kompas guli"},"description":{"en":"Compass Rose — a permanent Atlas Guild season avatar frame.","uz":"Kompas guli — Atlas gildiyasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_atlas_frame.svg","tier":null},{"id":"season_atlas_crest","version":1,"kind":"frame","name":{"en":"Voyager Crest","uz":"Sayyoh nishoni"},"description":{"en":"Voyager Crest — a permanent Atlas Guild season avatar frame.","uz":"Sayyoh nishoni — Atlas gildiyasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_atlas_crest.svg","tier":null},{"id":"season_atlas_vista","version":1,"kind":"cover","name":{"en":"Floating Atlas","uz":"Suzuvchi atlas"},"description":{"en":"Floating Atlas — a permanent Atlas Guild season profile cover.","uz":"Suzuvchi atlas — Atlas gildiyasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_atlas_vista.svg","tier":null},{"id":"season_atlas_realm","version":1,"kind":"cover","name":{"en":"Uncharted Isles","uz":"Noma’lum orollar"},"description":{"en":"Uncharted Isles — a permanent Atlas Guild season profile cover.","uz":"Noma’lum orollar — Atlas gildiyasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_atlas_realm.svg","tier":null},{"id":"season_atlas_scholar","version":1,"kind":"title","name":{"en":"Master Cartographer","uz":"Mohir xaritashunos"},"description":{"en":"Master Cartographer — a permanent Atlas Guild scholar season title and emblem.","uz":"Mohir xaritashunos — Atlas gildiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_atlas_scholar.svg","tier":"scholar"},{"id":"season_atlas_luminary","version":1,"kind":"title","name":{"en":"Worldweaver","uz":"Olam bunyodkori"},"description":{"en":"Worldweaver — a permanent Atlas Guild luminary season title and emblem.","uz":"Olam bunyodkori — Atlas gildiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_atlas_luminary.svg","tier":"luminary"}]'::jsonb),
('tide',2,'{"en":"Tidal Archives","uz":"Dengiz arxivlari"}'::jsonb,'[{"id":"season_tide_title","version":1,"kind":"title","name":{"en":"Wave Whisperer","uz":"To‘lqin bilimdoni"},"description":{"en":"Wave Whisperer — a permanent Tidal Archives apprentice season title and emblem.","uz":"To‘lqin bilimdoni — Dengiz arxivlari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_tide_title.svg","tier":"apprentice"},{"id":"season_tide_frame","version":1,"kind":"frame","name":{"en":"Coral Current","uz":"Marjon oqimi"},"description":{"en":"Coral Current — a permanent Tidal Archives season avatar frame.","uz":"Marjon oqimi — Dengiz arxivlari mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_tide_frame.svg","tier":null},{"id":"season_tide_crest","version":1,"kind":"frame","name":{"en":"Pearl Guardian","uz":"Marvarid qo‘riqchisi"},"description":{"en":"Pearl Guardian — a permanent Tidal Archives season avatar frame.","uz":"Marvarid qo‘riqchisi — Dengiz arxivlari mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_tide_crest.svg","tier":null},{"id":"season_tide_vista","version":1,"kind":"cover","name":{"en":"Jellyfish Ballet","uz":"Meduzalar raqsi"},"description":{"en":"Jellyfish Ballet — a permanent Tidal Archives season profile cover.","uz":"Meduzalar raqsi — Dengiz arxivlari mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_tide_vista.svg","tier":null},{"id":"season_tide_realm","version":1,"kind":"cover","name":{"en":"Coral Kingdom","uz":"Marjon saltanati"},"description":{"en":"Coral Kingdom — a permanent Tidal Archives season profile cover.","uz":"Marjon saltanati — Dengiz arxivlari mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_tide_realm.svg","tier":null},{"id":"season_tide_scholar","version":1,"kind":"title","name":{"en":"Abyssal Archivist","uz":"Tubanlik arxivchisi"},"description":{"en":"Abyssal Archivist — a permanent Tidal Archives scholar season title and emblem.","uz":"Tubanlik arxivchisi — Dengiz arxivlari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_tide_scholar.svg","tier":"scholar"},{"id":"season_tide_luminary","version":1,"kind":"title","name":{"en":"Leviathan Sage","uz":"Dengiz donishmandi"},"description":{"en":"Leviathan Sage — a permanent Tidal Archives luminary season title and emblem.","uz":"Dengiz donishmandi — Dengiz arxivlari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_tide_luminary.svg","tier":"luminary"}]'::jsonb),
('grove',3,'{"en":"Wildwood Wisdom","uz":"O‘rmon hikmati"}'::jsonb,'[{"id":"season_grove_title","version":1,"kind":"title","name":{"en":"Grove Guardian","uz":"O‘rmon posboni"},"description":{"en":"Grove Guardian — a permanent Wildwood Wisdom apprentice season title and emblem.","uz":"O‘rmon posboni — O‘rmon hikmati mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_grove_title.svg","tier":"apprentice"},{"id":"season_grove_frame","version":1,"kind":"frame","name":{"en":"Leaf Weave","uz":"Barglar halqasi"},"description":{"en":"Leaf Weave — a permanent Wildwood Wisdom season avatar frame.","uz":"Barglar halqasi — O‘rmon hikmati mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_grove_frame.svg","tier":null},{"id":"season_grove_crest","version":1,"kind":"frame","name":{"en":"Forest Spirit","uz":"O‘rmon ruhi"},"description":{"en":"Forest Spirit — a permanent Wildwood Wisdom season avatar frame.","uz":"O‘rmon ruhi — O‘rmon hikmati mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_grove_crest.svg","tier":null},{"id":"season_grove_vista","version":1,"kind":"cover","name":{"en":"Lantern Grove","uz":"Chiroqlar bog‘i"},"description":{"en":"Lantern Grove — a permanent Wildwood Wisdom season profile cover.","uz":"Chiroqlar bog‘i — O‘rmon hikmati mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_grove_vista.svg","tier":null},{"id":"season_grove_realm","version":1,"kind":"cover","name":{"en":"Sky Gardens","uz":"Osmon bog‘lari"},"description":{"en":"Sky Gardens — a permanent Wildwood Wisdom season profile cover.","uz":"Osmon bog‘lari — O‘rmon hikmati mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_grove_realm.svg","tier":null},{"id":"season_grove_scholar","version":1,"kind":"title","name":{"en":"Seed of Knowledge","uz":"Bilim niholi"},"description":{"en":"Seed of Knowledge — a permanent Wildwood Wisdom scholar season title and emblem.","uz":"Bilim niholi — O‘rmon hikmati mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_grove_scholar.svg","tier":"scholar"},{"id":"season_grove_luminary","version":1,"kind":"title","name":{"en":"Verdant Oracle","uz":"O‘rmon donishmandi"},"description":{"en":"Verdant Oracle — a permanent Wildwood Wisdom luminary season title and emblem.","uz":"O‘rmon donishmandi — O‘rmon hikmati mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_grove_luminary.svg","tier":"luminary"}]'::jsonb),
('cosmic',4,'{"en":"Celestial Academy","uz":"Koinot akademiyasi"}'::jsonb,'[{"id":"season_cosmic_title","version":1,"kind":"title","name":{"en":"Star Navigator","uz":"Yulduz yo‘lboshchisi"},"description":{"en":"Star Navigator — a permanent Celestial Academy apprentice season title and emblem.","uz":"Yulduz yo‘lboshchisi — Koinot akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_cosmic_title.svg","tier":"apprentice"},{"id":"season_cosmic_frame","version":1,"kind":"frame","name":{"en":"Orbital Ring","uz":"Orbita halqasi"},"description":{"en":"Orbital Ring — a permanent Celestial Academy season avatar frame.","uz":"Orbita halqasi — Koinot akademiyasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_cosmic_frame.svg","tier":null},{"id":"season_cosmic_crest","version":1,"kind":"frame","name":{"en":"Comet Crown","uz":"Kometa toji"},"description":{"en":"Comet Crown — a permanent Celestial Academy season avatar frame.","uz":"Kometa toji — Koinot akademiyasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_cosmic_crest.svg","tier":null},{"id":"season_cosmic_vista","version":1,"kind":"cover","name":{"en":"Planet Playground","uz":"Sayyoralar maydoni"},"description":{"en":"Planet Playground — a permanent Celestial Academy season profile cover.","uz":"Sayyoralar maydoni — Koinot akademiyasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_cosmic_vista.svg","tier":null},{"id":"season_cosmic_realm","version":1,"kind":"cover","name":{"en":"Rocket Postcard","uz":"Raketa sayohati"},"description":{"en":"Rocket Postcard — a permanent Celestial Academy season profile cover.","uz":"Raketa sayohati — Koinot akademiyasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_cosmic_realm.svg","tier":null},{"id":"season_cosmic_scholar","version":1,"kind":"title","name":{"en":"Astral Scholar","uz":"Koinot bilimdoni"},"description":{"en":"Astral Scholar — a permanent Celestial Academy scholar season title and emblem.","uz":"Koinot bilimdoni — Koinot akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_cosmic_scholar.svg","tier":"scholar"},{"id":"season_cosmic_luminary","version":1,"kind":"title","name":{"en":"Celestial Polymath","uz":"Koinot allomasi"},"description":{"en":"Celestial Polymath — a permanent Celestial Academy luminary season title and emblem.","uz":"Koinot allomasi — Koinot akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_cosmic_luminary.svg","tier":"luminary"}]'::jsonb),
('prism',5,'{"en":"Prism Academy","uz":"Prizma akademiyasi"}'::jsonb,'[{"id":"season_prism_title","version":1,"kind":"title","name":{"en":"Prism Prodigy","uz":"Prizma ustasi"},"description":{"en":"Prism Prodigy — a permanent Prism Academy apprentice season title and emblem.","uz":"Prizma ustasi — Prizma akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_prism_title.svg","tier":"apprentice"},{"id":"season_prism_frame","version":1,"kind":"frame","name":{"en":"Pixel Prism","uz":"Piksel prizmasi"},"description":{"en":"Pixel Prism — a permanent Prism Academy season avatar frame.","uz":"Piksel prizmasi — Prizma akademiyasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_prism_frame.svg","tier":null},{"id":"season_prism_crest","version":1,"kind":"frame","name":{"en":"Spectrum Halo","uz":"Ranglar toji"},"description":{"en":"Spectrum Halo — a permanent Prism Academy season avatar frame.","uz":"Ranglar toji — Prizma akademiyasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_prism_crest.svg","tier":null},{"id":"season_prism_vista","version":1,"kind":"cover","name":{"en":"Crystal Arcade","uz":"Kristallar maydoni"},"description":{"en":"Crystal Arcade — a permanent Prism Academy season profile cover.","uz":"Kristallar maydoni — Prizma akademiyasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_prism_vista.svg","tier":null},{"id":"season_prism_realm","version":1,"kind":"cover","name":{"en":"Impossible Stairway","uz":"G‘aroyib zinapoya"},"description":{"en":"Impossible Stairway — a permanent Prism Academy season profile cover.","uz":"G‘aroyib zinapoya — Prizma akademiyasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_prism_realm.svg","tier":null},{"id":"season_prism_scholar","version":1,"kind":"title","name":{"en":"Light Alchemist","uz":"Nur alkimyogari"},"description":{"en":"Light Alchemist — a permanent Prism Academy scholar season title and emblem.","uz":"Nur alkimyogari — Prizma akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_prism_scholar.svg","tier":"scholar"},{"id":"season_prism_luminary","version":1,"kind":"title","name":{"en":"Infinite Geometer","uz":"Cheksizlik handasashunosi"},"description":{"en":"Infinite Geometer — a permanent Prism Academy luminary season title and emblem.","uz":"Cheksizlik handasashunosi — Prizma akademiyasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_prism_luminary.svg","tier":"luminary"}]'::jsonb),
('ember',6,'{"en":"Loreforge","uz":"Bilim ustaxonasi"}'::jsonb,'[{"id":"season_ember_title","version":1,"kind":"title","name":{"en":"Spark Keeper","uz":"Uchqun posboni"},"description":{"en":"Spark Keeper — a permanent Loreforge apprentice season title and emblem.","uz":"Uchqun posboni — Bilim ustaxonasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_ember_title.svg","tier":"apprentice"},{"id":"season_ember_frame","version":1,"kind":"frame","name":{"en":"Molten Loop","uz":"Olov halqasi"},"description":{"en":"Molten Loop — a permanent Loreforge season avatar frame.","uz":"Olov halqasi — Bilim ustaxonasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_ember_frame.svg","tier":null},{"id":"season_ember_crest","version":1,"kind":"frame","name":{"en":"Dragon Ember","uz":"Ajdar uchquni"},"description":{"en":"Dragon Ember — a permanent Loreforge season avatar frame.","uz":"Ajdar uchquni — Bilim ustaxonasi mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_ember_crest.svg","tier":null},{"id":"season_ember_vista","version":1,"kind":"cover","name":{"en":"Cloud Forge","uz":"Bulutlar ustaxonasi"},"description":{"en":"Cloud Forge — a permanent Loreforge season profile cover.","uz":"Bulutlar ustaxonasi — Bilim ustaxonasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_ember_vista.svg","tier":null},{"id":"season_ember_realm","version":1,"kind":"cover","name":{"en":"Phoenix Flight","uz":"Qaqnus parvozi"},"description":{"en":"Phoenix Flight — a permanent Loreforge season profile cover.","uz":"Qaqnus parvozi — Bilim ustaxonasi mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_ember_realm.svg","tier":null},{"id":"season_ember_scholar","version":1,"kind":"title","name":{"en":"Runesmith","uz":"Bitiklar ustasi"},"description":{"en":"Runesmith — a permanent Loreforge scholar season title and emblem.","uz":"Bitiklar ustasi — Bilim ustaxonasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_ember_scholar.svg","tier":"scholar"},{"id":"season_ember_luminary","version":1,"kind":"title","name":{"en":"Phoenix Loremaster","uz":"Qaqnus bilimdoni"},"description":{"en":"Phoenix Loremaster — a permanent Loreforge luminary season title and emblem.","uz":"Qaqnus bilimdoni — Bilim ustaxonasi mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_ember_luminary.svg","tier":"luminary"}]'::jsonb),
('summit',7,'{"en":"Summit Scholars","uz":"Cho‘qqi bilimdonlari"}'::jsonb,'[{"id":"season_summit_title","version":1,"kind":"title","name":{"en":"Summit Seeker","uz":"Cho‘qqi izlovchisi"},"description":{"en":"Summit Seeker — a permanent Summit Scholars apprentice season title and emblem.","uz":"Cho‘qqi izlovchisi — Cho‘qqi bilimdonlari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_summit_title.svg","tier":"apprentice"},{"id":"season_summit_frame","version":1,"kind":"frame","name":{"en":"Alpine Badge","uz":"Tog‘ nishoni"},"description":{"en":"Alpine Badge — a permanent Summit Scholars season avatar frame.","uz":"Tog‘ nishoni — Cho‘qqi bilimdonlari mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_summit_frame.svg","tier":null},{"id":"season_summit_crest","version":1,"kind":"frame","name":{"en":"Aurora Crest","uz":"Qutb yog‘dusi"},"description":{"en":"Aurora Crest — a permanent Summit Scholars season avatar frame.","uz":"Qutb yog‘dusi — Cho‘qqi bilimdonlari mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_summit_crest.svg","tier":null},{"id":"season_summit_vista","version":1,"kind":"cover","name":{"en":"Above the Clouds","uz":"Bulutlardan yuqorida"},"description":{"en":"Above the Clouds — a permanent Summit Scholars season profile cover.","uz":"Bulutlardan yuqorida — Cho‘qqi bilimdonlari mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_summit_vista.svg","tier":null},{"id":"season_summit_realm","version":1,"kind":"cover","name":{"en":"Aurora Basecamp","uz":"Yog‘duli qarorgoh"},"description":{"en":"Aurora Basecamp — a permanent Summit Scholars season profile cover.","uz":"Yog‘duli qarorgoh — Cho‘qqi bilimdonlari mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_summit_realm.svg","tier":null},{"id":"season_summit_scholar","version":1,"kind":"title","name":{"en":"Horizon Astronomer","uz":"Ufq astronomi"},"description":{"en":"Horizon Astronomer — a permanent Summit Scholars scholar season title and emblem.","uz":"Ufq astronomi — Cho‘qqi bilimdonlari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_summit_scholar.svg","tier":"scholar"},{"id":"season_summit_luminary","version":1,"kind":"title","name":{"en":"Skybound Sage","uz":"Osmon donishmandi"},"description":{"en":"Skybound Sage — a permanent Summit Scholars luminary season title and emblem.","uz":"Osmon donishmandi — Cho‘qqi bilimdonlari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_summit_luminary.svg","tier":"luminary"}]'::jsonb),
('oasis',8,'{"en":"Mirage Manuscripts","uz":"Sarob qo‘lyozmalari"}'::jsonb,'[{"id":"season_oasis_title","version":1,"kind":"title","name":{"en":"Mirage Walker","uz":"Sarob sayyohi"},"description":{"en":"Mirage Walker — a permanent Mirage Manuscripts apprentice season title and emblem.","uz":"Sarob sayyohi — Sarob qo‘lyozmalari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_oasis_title.svg","tier":"apprentice"},{"id":"season_oasis_frame","version":1,"kind":"frame","name":{"en":"Dune Ribbon","uz":"Qum tasmasi"},"description":{"en":"Dune Ribbon — a permanent Mirage Manuscripts season avatar frame.","uz":"Qum tasmasi — Sarob qo‘lyozmalari mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_oasis_frame.svg","tier":null},{"id":"season_oasis_crest","version":1,"kind":"frame","name":{"en":"Oasis Jewel","uz":"Voha gavhari"},"description":{"en":"Oasis Jewel — a permanent Mirage Manuscripts season avatar frame.","uz":"Voha gavhari — Sarob qo‘lyozmalari mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_oasis_crest.svg","tier":null},{"id":"season_oasis_vista","version":1,"kind":"cover","name":{"en":"Desert Caravan","uz":"Sahro karvoni"},"description":{"en":"Desert Caravan — a permanent Mirage Manuscripts season profile cover.","uz":"Sahro karvoni — Sarob qo‘lyozmalari mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_oasis_vista.svg","tier":null},{"id":"season_oasis_realm","version":1,"kind":"cover","name":{"en":"Moonpool Palace","uz":"Oy nuri saroyi"},"description":{"en":"Moonpool Palace — a permanent Mirage Manuscripts season profile cover.","uz":"Oy nuri saroyi — Sarob qo‘lyozmalari mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_oasis_realm.svg","tier":null},{"id":"season_oasis_scholar","version":1,"kind":"title","name":{"en":"Sands of Wisdom","uz":"Hikmat qumlari"},"description":{"en":"Sands of Wisdom — a permanent Mirage Manuscripts scholar season title and emblem.","uz":"Hikmat qumlari — Sarob qo‘lyozmalari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_oasis_scholar.svg","tier":"scholar"},{"id":"season_oasis_luminary","version":1,"kind":"title","name":{"en":"Mirage Oracle","uz":"Sarob donishmandi"},"description":{"en":"Mirage Oracle — a permanent Mirage Manuscripts luminary season title and emblem.","uz":"Sarob donishmandi — Sarob qo‘lyozmalari mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_oasis_luminary.svg","tier":"luminary"}]'::jsonb),
('nocturne',9,'{"en":"Midnight Archive","uz":"Tungi kutubxona"}'::jsonb,'[{"id":"season_nocturne_title","version":1,"kind":"title","name":{"en":"Midnight Scholar","uz":"Tun bilimdoni"},"description":{"en":"Midnight Scholar — a permanent Midnight Archive apprentice season title and emblem.","uz":"Tun bilimdoni — Tungi kutubxona mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_nocturne_title.svg","tier":"apprentice"},{"id":"season_nocturne_frame","version":1,"kind":"frame","name":{"en":"Moonlit Quill","uz":"Oy nuridagi qalam"},"description":{"en":"Moonlit Quill — a permanent Midnight Archive season avatar frame.","uz":"Oy nuridagi qalam — Tungi kutubxona mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_nocturne_frame.svg","tier":null},{"id":"season_nocturne_crest","version":1,"kind":"frame","name":{"en":"Dreamkeeper","uz":"Orzular posboni"},"description":{"en":"Dreamkeeper — a permanent Midnight Archive season avatar frame.","uz":"Orzular posboni — Tungi kutubxona mavsumining doimiy avatar ramkasi."},"asset":"/assets/seasons/season_nocturne_crest.svg","tier":null},{"id":"season_nocturne_vista","version":1,"kind":"cover","name":{"en":"Flying Library","uz":"Uchuvchi kutubxona"},"description":{"en":"Flying Library — a permanent Midnight Archive season profile cover.","uz":"Uchuvchi kutubxona — Tungi kutubxona mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_nocturne_vista.svg","tier":null},{"id":"season_nocturne_realm","version":1,"kind":"cover","name":{"en":"Clockwork Dreams","uz":"Soatli orzular"},"description":{"en":"Clockwork Dreams — a permanent Midnight Archive season profile cover.","uz":"Soatli orzular — Tungi kutubxona mavsumining doimiy profil muqovasi."},"asset":"/assets/seasons/season_nocturne_realm.svg","tier":null},{"id":"season_nocturne_scholar","version":1,"kind":"title","name":{"en":"Owl of Athena","uz":"Afina boyqushi"},"description":{"en":"Owl of Athena — a permanent Midnight Archive scholar season title and emblem.","uz":"Afina boyqushi — Tungi kutubxona mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_nocturne_scholar.svg","tier":"scholar"},{"id":"season_nocturne_luminary","version":1,"kind":"title","name":{"en":"Keeper of Eternity","uz":"Abadiyat posboni"},"description":{"en":"Keeper of Eternity — a permanent Midnight Archive luminary season title and emblem.","uz":"Abadiyat posboni — Tungi kutubxona mavsumining doimiy unvoni va nishoni."},"asset":"/assets/seasons/season_nocturne_luminary.svg","tier":"luminary"}]'::jsonb);
