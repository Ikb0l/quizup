-- Optional offline finals. Does not write rating, XP, season outcomes or cosmetic grants.
CREATE TABLE season_championships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL UNIQUE REFERENCES seasons(id),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN('draft','published','inviting','check_in','completed','cancelled')),
 revision bigint NOT NULL DEFAULT 1,config jsonb NOT NULL,config_hash text NOT NULL,
 snapshot_id uuid,outcome_revision bigint,frozen_at timestamptz,results_published_at timestamptz,results_revision bigint NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE season_championship_candidates (
 championship_id uuid NOT NULL REFERENCES season_championships(id),user_id uuid NOT NULL,
 qualification_order integer NOT NULL,season_place integer,rating integer NOT NULL,
 qualifying_games integer NOT NULL,distinct_opponents integer NOT NULL,rated_games integer NOT NULL,
 review text NOT NULL DEFAULT 'pending' CHECK(review IN('pending','verified','disqualified')),review_reason text,
 invitation text NOT NULL DEFAULT 'none' CHECK(invitation IN('none','review_pending','waitlisted','invited','accepted','declined','expired','checked_in','disqualified')),
 revision bigint NOT NULL DEFAULT 1,invited_at timestamptz,responded_at timestamptz,checked_in_at timestamptz,
 PRIMARY KEY(championship_id,user_id),UNIQUE(championship_id,qualification_order)
);
CREATE INDEX season_championship_candidate_page ON season_championship_candidates(championship_id,qualification_order);
CREATE TABLE season_championship_results (
 championship_id uuid NOT NULL REFERENCES season_championships(id),user_id uuid NOT NULL,place integer NOT NULL CHECK(place>0),note text,
 published_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(championship_id,user_id),UNIQUE(championship_id,place),
 FOREIGN KEY(championship_id,user_id) REFERENCES season_championship_candidates(championship_id,user_id)
);
CREATE TABLE season_championship_honors (
 id bigserial NOT NULL UNIQUE,
 championship_id uuid NOT NULL,user_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN('qualifier','finalist','champion')),
 earned_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(championship_id,user_id,kind),
 FOREIGN KEY(championship_id,user_id) REFERENCES season_championship_candidates(championship_id,user_id)
);
CREATE TABLE season_championship_fulfillments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),championship_id uuid NOT NULL,user_id uuid NOT NULL,prize_id text NOT NULL,prize jsonb NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','fulfilled','unclaimed')),revision bigint NOT NULL DEFAULT 1,
 reason text,recorded_at timestamptz,UNIQUE(championship_id,user_id,prize_id),
 FOREIGN KEY(championship_id,user_id) REFERENCES season_championship_results(championship_id,user_id)
);
CREATE TABLE season_championship_mutations (
 operation_id uuid PRIMARY KEY,actor_id uuid NOT NULL,season_id uuid NOT NULL REFERENCES seasons(id),action text NOT NULL,
 request_hash text NOT NULL,response jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE season_championship_audit (
 id bigserial PRIMARY KEY,season_id uuid NOT NULL REFERENCES seasons(id),operation_id uuid NOT NULL,actor_id uuid NOT NULL,
 action text NOT NULL,reason text NOT NULL,before_data jsonb,after_data jsonb,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX season_championship_audit_page ON season_championship_audit(season_id,id DESC);
CREATE TABLE season_championship_notices (
 championship_id uuid NOT NULL,user_id uuid NOT NULL,event_key text NOT NULL,notification_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(championship_id,user_id,event_key),
 FOREIGN KEY(championship_id,user_id) REFERENCES season_championship_candidates(championship_id,user_id)
);
CREATE TRIGGER season_championship_result_immutable BEFORE UPDATE OR DELETE ON season_championship_results FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TRIGGER season_championship_honor_immutable BEFORE UPDATE OR DELETE ON season_championship_honors FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TRIGGER season_championship_mutation_immutable BEFORE UPDATE OR DELETE ON season_championship_mutations FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TRIGGER season_championship_audit_immutable BEFORE UPDATE OR DELETE ON season_championship_audit FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE FUNCTION season_championship_frozen() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CHAMPIONSHIP_IMMUTABLE';END IF;
 IF OLD.state<>'draft' AND (NEW.config IS DISTINCT FROM OLD.config OR NEW.config_hash IS DISTINCT FROM OLD.config_hash) THEN RAISE EXCEPTION 'CHAMPIONSHIP_CONFIG_FROZEN';END IF;
 IF OLD.frozen_at IS NOT NULL AND (NEW.snapshot_id,NEW.outcome_revision,NEW.frozen_at) IS DISTINCT FROM (OLD.snapshot_id,OLD.outcome_revision,OLD.frozen_at) THEN RAISE EXCEPTION 'CHAMPIONSHIP_ROSTER_FROZEN';END IF;
 IF OLD.results_published_at IS NOT NULL AND(NEW.results_published_at,NEW.results_revision) IS DISTINCT FROM(OLD.results_published_at,OLD.results_revision) THEN RAISE EXCEPTION 'CHAMPIONSHIP_RESULTS_FROZEN';END IF;
 IF OLD.state IN('completed','cancelled') AND NEW.state<>OLD.state THEN RAISE EXCEPTION 'CHAMPIONSHIP_TERMINAL';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER season_championship_frozen BEFORE UPDATE OR DELETE ON season_championships FOR EACH ROW EXECUTE FUNCTION season_championship_frozen();
CREATE FUNCTION season_championship_candidate_frozen() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CHAMPIONSHIP_ROSTER_FROZEN';END IF;
 IF EXISTS(SELECT 1 FROM season_championships WHERE id=OLD.championship_id AND state IN('completed','cancelled')) THEN RAISE EXCEPTION 'CHAMPIONSHIP_TERMINAL';END IF;
 IF (NEW.championship_id,NEW.user_id,NEW.qualification_order,NEW.season_place,NEW.rating,NEW.qualifying_games,NEW.distinct_opponents,NEW.rated_games)
 IS DISTINCT FROM (OLD.championship_id,OLD.user_id,OLD.qualification_order,OLD.season_place,OLD.rating,OLD.qualifying_games,OLD.distinct_opponents,OLD.rated_games) THEN RAISE EXCEPTION 'CHAMPIONSHIP_ROSTER_FROZEN';END IF;
 RETURN NEW;END $$;
CREATE TRIGGER season_championship_candidate_frozen BEFORE UPDATE OR DELETE ON season_championship_candidates FOR EACH ROW EXECUTE FUNCTION season_championship_candidate_frozen();

CREATE FUNCTION season_championship_validate_config(p jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE k text;v jsonb;ids integer;ct integer;
BEGIN
 IF p IS NULL OR jsonb_typeof(p)<>'object' OR NOT(p ?& ARRAY['schemaVersion','capacity','title','description','eventStartsAtMs','eventEndsAtMs','timezone','venue','address','attendanceInstructions','rules','rsvpDeadlineMs','tiePolicy','prizes']) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_CONFIG';END IF;
 IF p->>'schemaVersion' IS DISTINCT FROM '1' OR p->>'tiePolicy' IS DISTINCT FROM 'rating_qualifying_games_opponents_rated_games_user_id'
 OR jsonb_typeof(p->'capacity')<>'number' OR (p->>'capacity')::numeric<>trunc((p->>'capacity')::numeric) OR (p->>'capacity')::integer NOT BETWEEN 1 AND 1000
 OR jsonb_typeof(p->'eventStartsAtMs')<>'number' OR jsonb_typeof(p->'rsvpDeadlineMs')<>'number'
 OR (p->>'rsvpDeadlineMs')::numeric>=(p->>'eventStartsAtMs')::numeric
 OR (p->>'rsvpDeadlineMs')::numeric<=0 OR (p->>'rsvpDeadlineMs')::numeric<>trunc((p->>'rsvpDeadlineMs')::numeric)
 OR (p->>'eventStartsAtMs')::numeric<>trunc((p->>'eventStartsAtMs')::numeric)
 OR (p->>'eventStartsAtMs')::numeric NOT BETWEEN 1 AND 4102444800000
 OR NOT EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=p->>'timezone')
 OR jsonb_typeof(p->'prizes')<>'array' OR jsonb_array_length(p->'prizes')>50 THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_CONFIG';END IF;
 IF p->'eventEndsAtMs'<>'null'::jsonb AND (jsonb_typeof(p->'eventEndsAtMs')<>'number' OR (p->>'eventEndsAtMs')::numeric<=(p->>'eventStartsAtMs')::numeric OR (p->>'eventEndsAtMs')::numeric>4102444800000 OR (p->>'eventEndsAtMs')::numeric<>trunc((p->>'eventEndsAtMs')::numeric)) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_EVENT_END';END IF;
 FOREACH k IN ARRAY ARRAY['title','description','venue','address','attendanceInstructions','rules'] LOOP
  v=p->k;IF jsonb_typeof(v)<>'object' OR NOT(v ?& ARRAY['en','uz']) OR jsonb_typeof(v->'en')<>'string' OR jsonb_typeof(v->'uz')<>'string'
   OR length(v->>'en')>5000 OR length(v->>'uz')>5000 OR (v->>'en')~'[<>]' OR (v->>'uz')~'[<>]' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_TEXT';END IF;
 END LOOP;
 FOR v IN SELECT value FROM jsonb_array_elements(p->'prizes') LOOP
  IF jsonb_typeof(v)<>'object' OR NOT(v ?& ARRAY['id','maximumPlace','name','description']) OR NOT((v->'name') ?& ARRAY['en','uz']) OR NOT((v->'description') ?& ARRAY['en','uz']) OR coalesce(v->>'id','')!~'^[a-zA-Z0-9_-]{1,64}$' OR jsonb_typeof(v->'maximumPlace')<>'number'
   OR (v->>'maximumPlace')::numeric<>trunc((v->>'maximumPlace')::numeric) OR (v->>'maximumPlace')::integer NOT BETWEEN 1 AND 1000
   OR jsonb_typeof(v#>'{name,en}')<>'string' OR jsonb_typeof(v#>'{name,uz}')<>'string'
   OR jsonb_typeof(v#>'{description,en}')<>'string' OR jsonb_typeof(v#>'{description,uz}')<>'string' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_PRIZE';END IF;
  FOREACH k IN ARRAY ARRAY['name','description'] LOOP
   IF length(v#>>ARRAY[k,'en'])>5000 OR length(v#>>ARRAY[k,'uz'])>5000 OR (v#>>ARRAY[k,'en'])~'[<>]' OR (v#>>ARRAY[k,'uz'])~'[<>]' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_PRIZE_TEXT';END IF;
  END LOOP;
 END LOOP;
 SELECT count(*),count(DISTINCT value->>'id') INTO ct,ids FROM jsonb_array_elements(p->'prizes');
 IF ct<>ids THEN RAISE EXCEPTION 'CHAMPIONSHIP_DUPLICATE_PRIZE';END IF;
END $$;

CREATE FUNCTION season_championship_honors_json(p_id uuid,p_user uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',h.kind,'earnedAtMs',season_ms(h.earned_at),'seasonId',c.season_id,'championshipId',c.id) ORDER BY h.earned_at,h.kind),'[]'::jsonb)
 FROM season_championship_honors h JOIN season_championships c ON c.id=h.championship_id
 JOIN season_championship_candidates a ON a.championship_id=c.id AND a.user_id=h.user_id
 WHERE h.championship_id=p_id AND h.user_id=p_user AND a.review<>'disqualified' AND c.state<>'cancelled'
 AND(c.state='completed' OR c.outcome_revision=(SELECT outcome_revision FROM seasons WHERE id=c.season_id))
$$;
CREATE FUNCTION season_championship_candidate_json(a season_championship_candidates) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('userId',a.user_id,'displayName','Player','avatarUrl','','qualificationOrder',a.qualification_order,
 'seasonPlace',a.season_place,'rating',a.rating,'qualifyingGames',a.qualifying_games,'distinctOpponents',a.distinct_opponents,'ratedGames',a.rated_games,
 'review',a.review,'reviewReason',a.review_reason,'invitation',a.invitation,'revision',a.revision,'invitedAtMs',season_ms(a.invited_at),
 'respondedAtMs',season_ms(a.responded_at),'checkedInAtMs',season_ms(a.checked_in_at),'waitlistPosition',
 CASE WHEN a.invitation='waitlisted' THEN (SELECT count(*) FROM season_championship_candidates b WHERE b.championship_id=a.championship_id AND b.invitation='waitlisted' AND b.qualification_order<=a.qualification_order) END,
 'honors',season_championship_honors_json(a.championship_id,a.user_id))
$$;
CREATE FUNCTION season_championship_overview(p_season uuid,p_user uuid,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE c season_championships%ROWTYPE;r jsonb;own jsonb;cutoff jsonb;result jsonb;live boolean;cap integer;cut integer;ct integer;ties integer;changed boolean;
BEGIN
 r=season_rules(p_season);IF r IS NULL OR NOT EXISTS(SELECT 1 FROM seasons WHERE id=p_season AND(p_admin OR lifecycle<>'draft')) THEN RAISE EXCEPTION 'CHAMPIONSHIP_SEASON_NOT_FOUND';END IF;
 SELECT * INTO c FROM season_championships WHERE season_id=p_season AND(p_admin OR state<>'draft');
 result=jsonb_build_object('schemaVersion',1,'seasonId',p_season,'serverNowMs',season_ms(statement_timestamp()),'available',c.id IS NOT NULL,
 'championshipId',c.id,'state',c.state,'revision',coalesce(c.revision,0),'config',c.config,'scope',r->'scope','topicId',r->'topicId','topics',r->'topics',
 'cutoff',NULL,'own',NULL,'capabilities',jsonb_build_object('accept',false,'decline',false),'resultsPublishedAtMs',season_ms(c.results_published_at));
 IF c.id IS NOT NULL THEN
  cap=(c.config->>'capacity')::integer;
  IF c.frozen_at IS NOT NULL THEN
   SELECT season_championship_candidate_json(a) INTO own FROM season_championship_candidates a WHERE championship_id=c.id AND user_id=p_user;
   SELECT count(*) INTO ct FROM season_championship_candidates WHERE championship_id=c.id;
   SELECT rating INTO cut FROM season_championship_candidates WHERE championship_id=c.id AND qualification_order=least(cap,ct);
   SELECT count(*) INTO ties FROM season_championship_candidates WHERE championship_id=c.id AND rating=cut;
  ELSE
   WITH candidates AS(SELECT e.*,row_number() OVER(ORDER BY rating DESC,qualifying_games DESC,distinct_opponents DESC,rated_games DESC,user_id)::integer ord,
    rank() OVER(ORDER BY rating DESC)::integer place FROM season_entries e WHERE season_id=p_season AND eligibility='eligible' AND qualified_at IS NOT NULL AND season_account_eligible(user_id))
   SELECT count(*),max(rating) FILTER(WHERE ord=least(cap,(SELECT count(*) FROM candidates))) INTO ct,cut FROM candidates;
   SELECT count(*) INTO ties FROM season_entries WHERE season_id=p_season AND eligibility='eligible' AND qualified_at IS NOT NULL AND season_account_eligible(user_id) AND rating=cut;
   WITH candidates AS(SELECT e.*,row_number() OVER(ORDER BY rating DESC,qualifying_games DESC,distinct_opponents DESC,rated_games DESC,user_id)::integer ord,
    rank() OVER(ORDER BY rating DESC)::integer place FROM season_entries e WHERE season_id=p_season AND eligibility='eligible' AND qualified_at IS NOT NULL AND season_account_eligible(user_id))
   SELECT jsonb_build_object('userId',user_id,'displayName','Player','avatarUrl','','qualificationOrder',ord,'seasonPlace',place,'rating',rating,
    'qualifyingGames',qualifying_games,'distinctOpponents',distinct_opponents,'ratedGames',rated_games,'review','pending','reviewReason',NULL,'invitation','none',
    'revision',0,'invitedAtMs',NULL,'respondedAtMs',NULL,'checkedInAtMs',NULL,'waitlistPosition',NULL,'honors','[]'::jsonb) INTO own FROM candidates WHERE user_id=p_user;
  END IF;
  changed=coalesce(c.outcome_revision<>(SELECT outcome_revision FROM seasons WHERE id=p_season),false);
  cutoff=jsonb_build_object('capacity',cap,'candidateCount',ct,'snapshotId',c.snapshot_id,'outcomeRevision',c.outcome_revision,
   'frozenAtMs',season_ms(c.frozen_at),'tiePolicy',c.config->'tiePolicy','cutoffRating',cut,'tiedAtCutoff',ties,'selection',CASE WHEN c.frozen_at IS NULL THEN 'provisional' ELSE 'frozen' END,'sourceChanged',changed);
  live=season_account_eligible(p_user);
  result=result||jsonb_build_object('cutoff',cutoff,'own',own,'capabilities',jsonb_build_object(
   'accept',coalesce(NOT changed AND live AND c.state='inviting' AND own->>'review'='verified' AND own->>'invitation'='invited' AND season_ms(statement_timestamp())<(c.config->>'rsvpDeadlineMs')::bigint,false),
   'decline',coalesce(NOT changed AND live AND c.state='inviting' AND own->>'review'='verified' AND own->>'invitation' IN('invited','accepted') AND season_ms(statement_timestamp())<(c.config->>'rsvpDeadlineMs')::bigint,false)));
 END IF;
 IF p_admin THEN
  result=result||jsonb_build_object('counts',(SELECT jsonb_build_object('pendingReview',count(*) FILTER(WHERE review='pending'),'verified',count(*) FILTER(WHERE review='verified'),
   'disqualified',count(*) FILTER(WHERE review='disqualified'),'invited',count(*) FILTER(WHERE invitation='invited'),'accepted',count(*) FILTER(WHERE invitation='accepted'),
   'waitlisted',count(*) FILTER(WHERE invitation='waitlisted'),'checkedIn',count(*) FILTER(WHERE invitation='checked_in')) FROM season_championship_candidates WHERE championship_id=c.id));
 ELSIF own IS NOT NULL THEN
  result=jsonb_set(result,'{own,reviewReason}','null'::jsonb); -- Internal integrity explanations are private.
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION season_championship_reseat(p_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE;a season_championship_candidates%ROWTYPE;desired text;seat integer=0;cap integer;notice uuid;promoted boolean;title_en text;title_uz text;body_en text;body_uz text;
BEGIN
 SELECT * INTO c FROM season_championships WHERE id=p_id FOR UPDATE;
 IF c.state<>'inviting' THEN RETURN;END IF;cap=(c.config->>'capacity')::integer;
 FOR a IN SELECT * FROM season_championship_candidates WHERE championship_id=p_id ORDER BY qualification_order FOR UPDATE LOOP
  IF a.review='disqualified' THEN desired='disqualified';
  ELSIF a.invitation IN('declined','expired') THEN desired=a.invitation;
  ELSE
   seat=seat+1;
   IF seat>cap THEN desired='waitlisted';
   ELSIF a.invitation IN('accepted','checked_in') THEN desired=a.invitation;
   ELSIF a.review='pending' THEN desired='review_pending';
   ELSIF season_ms(clock_timestamp())>=(c.config->>'rsvpDeadlineMs')::bigint THEN desired='expired';
   ELSE desired='invited';END IF;
  END IF;
  IF a.invitation<>desired THEN
   UPDATE season_championship_candidates SET invitation=desired,revision=revision+1,
    invited_at=CASE WHEN desired='invited' THEN coalesce(invited_at,clock_timestamp()) ELSE invited_at END WHERE championship_id=p_id AND user_id=a.user_id;
   IF desired='invited' THEN
    promoted=a.invitation='waitlisted';
    title_en=CASE WHEN promoted THEN 'A place is available in the offline final' ELSE 'Offline final invitation' END;
    title_uz=CASE WHEN promoted THEN 'Jonli finalda siz uchun joy bo‘shadi' ELSE 'Chempionatning jonli finaliga taklif' END;
    body_en=CASE WHEN promoted THEN 'You have moved up from the reserve list. Confirm attendance or decline before the deadline.' ELSE 'Your qualification is verified. Confirm attendance or decline before the deadline.' END;
    body_uz=CASE WHEN promoted THEN 'Zaxira ro‘yxatidan finalga taklif qilindingiz. Belgilangan muddatgacha ishtirokingizni tasdiqlang yoki taklifni rad eting.' ELSE 'Jonli finalga yo‘llanmangiz tasdiqlandi. Belgilangan muddatgacha ishtirokingizni tasdiqlang yoki taklifni rad eting.' END;
    INSERT INTO season_championship_honors(championship_id,user_id,kind) VALUES(p_id,a.user_id,'qualifier') ON CONFLICT DO NOTHING;
    notice=gen_random_uuid();
    INSERT INTO season_championship_notices(championship_id,user_id,event_key,notification_id) VALUES(p_id,a.user_id,'invitation',notice) ON CONFLICT DO NOTHING;
    IF FOUND THEN INSERT INTO notifications(id,user_id,type,title,body,data,action_url) VALUES(notice,a.user_id,'system',title_en,body_en,
     jsonb_build_object('type','season_championship_invitation','seasonId',c.season_id,'championshipId',c.id,
      'titleKey',CASE WHEN promoted THEN 'championship.promotionNotificationTitle' ELSE 'championship.invitationNotificationTitle' END,
      'bodyKey',CASE WHEN promoted THEN 'championship.promotionNotificationBody' ELSE 'championship.invitationNotificationBody' END,
      'localizedTitle',jsonb_build_object('en',title_en,'uz',title_uz),'localizedBody',jsonb_build_object('en',body_en,'uz',body_uz)), '/season/'||c.season_id);END IF;
   END IF;
  END IF;
 END LOOP;
END $$;

CREATE FUNCTION season_championship_mutate(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_action text,p_body jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c season_championships%ROWTYPE;s seasons%ROWTYPE;a season_championship_candidates%ROWTYPE;f season_championship_fulfillments%ROWTYPE;
 saved season_championship_mutations%ROWTYPE;before_doc jsonb;after_doc jsonb;op_reason text;v jsonb;final season_finalizations%ROWTYPE;n integer;target uuid;
BEGIN
 IF p_actor IS NULL OR p_operation IS NULL OR p_hash IS NULL OR p_expected IS NULL OR p_expected<0 THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_OPERATION';END IF;
 -- Per-operation lock comes first so identical concurrent retries see the original receipt.
 PERFORM pg_advisory_xact_lock(hashtextextended('championship:'||p_operation::text,0));
 SELECT * INTO saved FROM season_championship_mutations WHERE operation_id=p_operation;
 IF FOUND THEN
  IF saved.actor_id<>p_actor OR saved.season_id<>p_season OR saved.action<>p_action OR saved.request_hash<>p_hash THEN RAISE EXCEPTION 'CHAMPIONSHIP_OPERATION_CONFLICT';END IF;
  RETURN saved.response;
 END IF;
 SELECT * INTO s FROM seasons WHERE id=p_season AND schema_version=1 FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_SEASON_NOT_FOUND';END IF;
 -- Serialize creation and every capacity-affecting change without locking rating rows.
 PERFORM pg_advisory_xact_lock(hashtextextended('championship-season:'||p_season::text,0));
 SELECT * INTO c FROM season_championships WHERE season_id=p_season FOR UPDATE;
 before_doc=CASE WHEN c.id IS NULL THEN NULL ELSE season_championship_overview(p_season,p_actor,true) END;
 op_reason=trim(coalesce(p_body->>'reason',''));
 IF p_action<>'respond' AND(length(op_reason)<5 OR length(op_reason)>1000 OR op_reason~'[<>[:cntrl:]]') THEN RAISE EXCEPTION 'CHAMPIONSHIP_REASON_REQUIRED';END IF;
 IF p_action='save' THEN
  PERFORM season_championship_validate_config(p_body->'config');
  IF c.id IS NULL THEN
   IF p_expected<>0 THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
   INSERT INTO season_championships(season_id,config,config_hash) VALUES(p_season,p_body->'config',season_hash(p_body->'config')) RETURNING * INTO c;
  ELSE
   IF c.state<>'draft' THEN RAISE EXCEPTION 'CHAMPIONSHIP_CONFIG_FROZEN';END IF;
   IF c.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
   UPDATE season_championships SET config=p_body->'config',config_hash=season_hash(p_body->'config'),revision=revision+1,updated_at=clock_timestamp() WHERE id=c.id;
  END IF;
 ELSE
  IF c.id IS NULL THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_CONFIGURED';END IF;
  IF c.state IN('completed','cancelled') AND p_action<>'fulfill' THEN RAISE EXCEPTION 'CHAMPIONSHIP_TERMINAL';END IF;
  IF c.frozen_at IS NOT NULL AND c.outcome_revision<>s.outcome_revision AND p_action NOT IN('cancel','fulfill') THEN RAISE EXCEPTION 'CHAMPIONSHIP_SOURCE_CHANGED';END IF;
  IF p_action IN('review','check_in','respond') THEN
   target=CASE WHEN p_action='respond' THEN p_actor ELSE (p_body->>'userId')::uuid END;
   SELECT * INTO a FROM season_championship_candidates WHERE championship_id=c.id AND user_id=target FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_CANDIDATE';END IF;
   IF a.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
   before_doc=jsonb_build_object('event',before_doc,'candidate',season_championship_candidate_json(a));
  ELSIF p_action='fulfill' THEN
   SELECT * INTO f FROM season_championship_fulfillments WHERE championship_id=c.id AND id=(p_body->>'fulfillmentId')::uuid FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_PRIZE_NOT_FOUND';END IF;
   IF f.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
   before_doc=jsonb_build_object('event',before_doc,'fulfillment',to_jsonb(f));
  ELSIF c.revision<>p_expected THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVISION_CONFLICT';END IF;
  IF p_action='publish' THEN
   IF c.state<>'draft' OR s.lifecycle IN('draft','cancelled') OR (season_rules(s.id)->>'endsAtMs')::bigint>=(c.config->>'rsvpDeadlineMs')::bigint
    OR season_ms(clock_timestamp())>=(c.config->>'rsvpDeadlineMs')::bigint OR trim(c.config#>>'{venue,en}')='' OR trim(c.config#>>'{rules,en}')=''
    OR trim(c.config#>>'{title,en}')='' OR trim(c.config#>>'{title,uz}')='' OR trim(c.config#>>'{venue,uz}')='' OR trim(c.config#>>'{rules,uz}')='' THEN RAISE EXCEPTION 'CHAMPIONSHIP_NOT_READY';END IF;
   UPDATE season_championships SET state='published' WHERE id=c.id;
  ELSIF p_action='qualify' THEN
   IF c.state<>'published' OR s.lifecycle NOT IN('finalized','archived') OR s.outcome_revision<1
    OR season_ms(clock_timestamp())>=(c.config->>'rsvpDeadlineMs')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_FINAL_SEASON_REQUIRED';END IF;
   SELECT * INTO final FROM season_finalizations WHERE season_id=s.id AND revision=s.outcome_revision;
   IF NOT FOUND THEN RAISE EXCEPTION 'CHAMPIONSHIP_FINAL_SEASON_REQUIRED';END IF;
   INSERT INTO season_championship_candidates(championship_id,user_id,qualification_order,season_place,rating,qualifying_games,distinct_opponents,rated_games)
   SELECT c.id,user_id,row_number() OVER(ORDER BY rating DESC,qualifying_games DESC,distinct_opponents DESC,rated_games DESC,user_id),place,rating,qualifying_games,distinct_opponents,rated_games
   FROM season_outcomes WHERE season_id=s.id AND revision=final.revision AND eligibility='eligible' AND qualified AND season_account_eligible(user_id);
   UPDATE season_championships SET state='inviting',snapshot_id=final.snapshot_id,outcome_revision=final.revision,frozen_at=clock_timestamp() WHERE id=c.id;
   PERFORM season_championship_reseat(c.id);
  ELSIF p_action='review' THEN
   IF c.state NOT IN('inviting','check_in') OR a.review='disqualified' OR p_body->>'decision' NOT IN('verified','disqualified') THEN RAISE EXCEPTION 'CHAMPIONSHIP_REVIEW_NOT_ALLOWED';END IF;
   IF p_body->>'decision'='verified' AND NOT season_account_eligible(a.user_id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_ACCOUNT_INELIGIBLE';END IF;
   IF c.state='check_in' AND p_body->>'decision'='verified' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVITATIONS_CLOSED';END IF;
   UPDATE season_championship_candidates SET review=p_body->>'decision',review_reason=op_reason,
    invitation=CASE WHEN p_body->>'decision'='disqualified' THEN 'disqualified' ELSE invitation END,revision=revision+1 WHERE championship_id=c.id AND user_id=a.user_id;
   PERFORM season_championship_reseat(c.id);
  ELSIF p_action='respond' THEN
   IF c.state<>'inviting' OR a.review<>'verified' OR a.invitation NOT IN('invited','accepted') OR NOT season_account_eligible(p_actor)
    OR season_ms(clock_timestamp())>=(c.config->>'rsvpDeadlineMs')::bigint OR p_body->>'response' NOT IN('accept','decline') THEN RAISE EXCEPTION 'CHAMPIONSHIP_RESPONSE_NOT_ALLOWED';END IF;
   IF p_body->>'response'='accept' AND a.invitation<>'invited' THEN RAISE EXCEPTION 'CHAMPIONSHIP_ALREADY_RESPONDED';END IF;
   UPDATE season_championship_candidates SET invitation=CASE WHEN p_body->>'response'='accept' THEN 'accepted' ELSE 'declined' END,
    responded_at=clock_timestamp(),revision=revision+1 WHERE championship_id=c.id AND user_id=a.user_id;
   op_reason='Player '||(p_body->>'response');PERFORM season_championship_reseat(c.id);
  ELSIF p_action='expire_invitations' THEN
   IF c.state<>'inviting' OR season_ms(clock_timestamp())<(c.config->>'rsvpDeadlineMs')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_DEADLINE_NOT_REACHED';END IF;
   UPDATE season_championship_candidates SET invitation='expired',revision=revision+1 WHERE championship_id=c.id AND invitation IN('invited','review_pending','waitlisted');
  ELSIF p_action='open_check_in' THEN
   IF c.state<>'inviting' THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_STATE';END IF;
   IF season_ms(clock_timestamp())<(c.config->>'rsvpDeadlineMs')::bigint THEN RAISE EXCEPTION 'CHAMPIONSHIP_DEADLINE_NOT_REACHED';END IF;
   UPDATE season_championship_candidates SET invitation='expired',revision=revision+1 WHERE championship_id=c.id AND invitation IN('invited','review_pending','waitlisted');
   UPDATE season_championships SET state='check_in' WHERE id=c.id;
  ELSIF p_action='check_in' THEN
   IF c.state<>'check_in' OR a.review<>'verified' OR a.invitation<>'accepted' OR NOT season_account_eligible(a.user_id) THEN RAISE EXCEPTION 'CHAMPIONSHIP_CHECK_IN_NOT_ALLOWED';END IF;
   UPDATE season_championship_candidates SET invitation='checked_in',checked_in_at=clock_timestamp(),revision=revision+1 WHERE championship_id=c.id AND user_id=a.user_id;
  ELSIF p_action='publish_results' THEN
   IF c.state<>'check_in' OR jsonb_typeof(p_body->'results')<>'array' OR jsonb_array_length(p_body->'results')=0 OR jsonb_array_length(p_body->'results')>(c.config->>'capacity')::integer THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_RESULTS';END IF;
   FOR v IN SELECT value FROM jsonb_array_elements(p_body->'results') LOOP
    IF jsonb_typeof(v->'place')<>'number' OR (v->>'place')::numeric<>trunc((v->>'place')::numeric) OR (v->>'place')::integer NOT BETWEEN 1 AND (c.config->>'capacity')::integer
     OR length(coalesce(v->>'note',''))>1000 OR coalesce(v->>'note','')~'[<>[:cntrl:]]'
     OR NOT EXISTS(SELECT 1 FROM season_championship_candidates WHERE championship_id=c.id AND user_id=(v->>'userId')::uuid AND review='verified' AND invitation='checked_in' AND season_account_eligible(user_id)) THEN RAISE EXCEPTION 'CHAMPIONSHIP_INVALID_FINISHER';END IF;
    INSERT INTO season_championship_results(championship_id,user_id,place,note) VALUES(c.id,(v->>'userId')::uuid,(v->>'place')::integer,nullif(trim(v->>'note'),''));
   END LOOP;
   SELECT count(*) INTO n FROM season_championship_results WHERE championship_id=c.id;
   IF NOT EXISTS(SELECT 1 FROM season_championship_results WHERE championship_id=c.id AND place=1) THEN RAISE EXCEPTION 'CHAMPIONSHIP_WINNER_REQUIRED';END IF;
   INSERT INTO season_championship_honors(championship_id,user_id,kind) SELECT c.id,user_id,'finalist' FROM season_championship_results WHERE championship_id=c.id ON CONFLICT DO NOTHING;
   INSERT INTO season_championship_honors(championship_id,user_id,kind) SELECT c.id,user_id,'champion' FROM season_championship_results WHERE championship_id=c.id AND place=1 ON CONFLICT DO NOTHING;
   INSERT INTO season_championship_fulfillments(championship_id,user_id,prize_id,prize)
   SELECT c.id,r.user_id,p.value->>'id',p.value FROM season_championship_results r CROSS JOIN jsonb_array_elements(c.config->'prizes') p WHERE r.championship_id=c.id AND r.place<=(p.value->>'maximumPlace')::integer ON CONFLICT DO NOTHING;
   UPDATE season_championships SET state='completed',results_published_at=clock_timestamp(),results_revision=revision+1 WHERE id=c.id;
  ELSIF p_action='fulfill' THEN
   IF c.state<>'completed' OR p_body->>'state' NOT IN('fulfilled','unclaimed') THEN RAISE EXCEPTION 'CHAMPIONSHIP_FULFILLMENT_NOT_ALLOWED';END IF;
   UPDATE season_championship_fulfillments SET state=p_body->>'state',reason=op_reason,recorded_at=clock_timestamp(),revision=revision+1 WHERE id=f.id;
  ELSIF p_action='cancel' THEN UPDATE season_championships SET state='cancelled' WHERE id=c.id;
  ELSE RAISE EXCEPTION 'CHAMPIONSHIP_UNSUPPORTED_OPERATION';END IF;
  UPDATE season_championships SET revision=revision+1,updated_at=clock_timestamp() WHERE id=c.id;
 END IF;
 after_doc=season_championship_overview(p_season,p_actor,p_action<>'respond');
 INSERT INTO season_championship_mutations(operation_id,actor_id,season_id,action,request_hash,response) VALUES(p_operation,p_actor,p_season,p_action,p_hash,after_doc);
 INSERT INTO season_championship_audit(season_id,operation_id,actor_id,action,reason,before_data,after_data) VALUES(p_season,p_operation,p_actor,p_action,op_reason,before_doc,
  jsonb_build_object('event',season_championship_overview(p_season,p_actor,true),'target',p_body->'userId','decision',p_body->'decision','fulfillmentId',p_body->'fulfillmentId','fulfillmentState',p_body->'state',
   'candidate',(SELECT season_championship_candidate_json(x) FROM season_championship_candidates x WHERE championship_id=c.id AND user_id=target),
   'fulfillment',(SELECT to_jsonb(x) FROM season_championship_fulfillments x WHERE id=f.id)));
 RETURN after_doc;
END $$;
