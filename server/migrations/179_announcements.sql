-- Editorial drafts are separate from the version players can read. No existing
-- Home configuration, follows, competition data or media is removed.
CREATE TABLE announcements (
 id uuid PRIMARY KEY,
 draft jsonb NOT NULL,
 published jsonb,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 published_revision integer,
 withdrawn boolean NOT NULL DEFAULT false,
 created_by uuid NOT NULL,
 updated_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 published_at timestamptz
);
CREATE TABLE announcement_revisions (
 announcement_id uuid NOT NULL REFERENCES announcements(id),
 revision integer NOT NULL,
 operation text NOT NULL CHECK (operation IN ('save','publish','withdraw')),
 content jsonb NOT NULL,
 actor_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(announcement_id,revision)
);
CREATE TABLE announcement_operations (
 actor_id uuid NOT NULL,
 request_id uuid NOT NULL,
 request jsonb NOT NULL,
 result jsonb NOT NULL,
 PRIMARY KEY(actor_id,request_id)
);
CREATE TABLE announcement_states (
 announcement_id uuid NOT NULL REFERENCES announcements(id),
 user_id uuid NOT NULL,
 viewed_at timestamptz,
 clicked_at timestamptz,
 dismissed_at timestamptz,
 popup_at timestamptz,
 PRIMARY KEY(announcement_id,user_id)
);
CREATE INDEX announcement_states_user ON announcement_states(user_id);
CREATE INDEX announcements_published ON announcements(published_at DESC) WHERE published IS NOT NULL AND NOT withdrawn;
CREATE TABLE announcement_images (
 id uuid PRIMARY KEY,
 content_hash text NOT NULL UNIQUE,
 jpeg bytea NOT NULL CHECK (octet_length(jpeg) <= 98304),
 width integer NOT NULL CHECK(width BETWEEN 32 AND 1280),
 height integer NOT NULL CHECK(height BETWEEN 32 AND 1280),
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION announcement_audience_matches(p jsonb, u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT CASE p->'audience'->>'kind'
 WHEN 'everyone' THEN true
 WHEN 'users' THEN (p->'audience'->'userIds') ? u::text
 WHEN 'tournament' THEN EXISTS(SELECT 1 FROM tournament_participants t WHERE t.tournament_id=(p->'audience'->>'id')::uuid AND t.user_id=u AND t.status NOT IN('withdrawn','disqualified'))
 WHEN 'season' THEN EXISTS(SELECT 1 FROM season_entries e JOIN seasons s ON s.id=e.season_id WHERE e.season_id=(p->'audience'->>'id')::uuid AND e.user_id=u AND e.eligibility='eligible' AND s.removed_from_app_at IS NULL)
 ELSE false END
$$;

CREATE FUNCTION announcement_available(a announcements, u uuid, include_expired boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT a.published IS NOT NULL AND NOT a.withdrawn
 AND coalesce((a.published->>'startsAt')::timestamptz,a.published_at)<=now()
 AND (include_expired OR a.published->>'endsAt' IS NULL OR (a.published->>'endsAt')::timestamptz>now())
 AND announcement_audience_matches(a.published,u)
$$;

CREATE FUNCTION announcement_save(actor uuid, request_id uuid, p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE a announcements%ROWTYPE; existing announcement_operations%ROWTYPE; doc jsonb; result jsonb; item jsonb; target uuid; op text:=p->>'operation';
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('announcement-operation:'||actor::text||':'||request_id::text,0));
 SELECT * INTO existing FROM announcement_operations WHERE actor_id=actor AND announcement_operations.request_id=announcement_save.request_id;
 IF FOUND THEN
   IF existing.request<>p THEN RAISE EXCEPTION 'ANNOUNCEMENT_REQUEST_CONFLICT'; END IF;
   RETURN existing.result;
 END IF;
 IF op NOT IN('save','publish','withdraw') THEN RAISE EXCEPTION 'ANNOUNCEMENT_INVALID'; END IF;
 target:=(p->>'id')::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended('announcement:'||target::text,0));
 SELECT * INTO a FROM announcements WHERE id=target FOR UPDATE;
 IF FOUND THEN
   IF a.revision<>(p->>'expectedRevision')::integer THEN RAISE EXCEPTION 'ANNOUNCEMENT_STALE'; END IF;
 ELSE
   IF (p->>'expectedRevision')::integer<>0 OR op='withdraw' THEN RAISE EXCEPTION 'ANNOUNCEMENT_STALE'; END IF;
 END IF;
 doc:=CASE WHEN op='withdraw' THEN a.draft ELSE p->'document' END;
 -- The RPC validates the complete text/shape contract; referenced objects are
 -- checked here inside the publication transaction so stale IDs cannot publish.
 IF op='publish' THEN
 IF doc->'audience'->>'kind'='users' AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(doc->'audience'->'userIds') v LEFT JOIN users u ON u.id=v::uuid WHERE u.id IS NULL) THEN RAISE EXCEPTION 'ANNOUNCEMENT_USER_UNAVAILABLE'; END IF;
 IF doc->'audience'->>'kind'='tournament' AND NOT EXISTS(SELECT 1 FROM tournaments WHERE id=(doc->'audience'->>'id')::uuid) THEN RAISE EXCEPTION 'ANNOUNCEMENT_COMPETITION_UNAVAILABLE'; END IF;
 IF doc->'audience'->>'kind'='season' AND NOT EXISTS(SELECT 1 FROM seasons WHERE id=(doc->'audience'->>'id')::uuid AND removed_from_app_at IS NULL) THEN RAISE EXCEPTION 'ANNOUNCEMENT_COMPETITION_UNAVAILABLE'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(doc->'images') LOOP
   IF NOT EXISTS(SELECT 1 FROM announcement_images WHERE id=(item->>'id')::uuid) THEN RAISE EXCEPTION 'ANNOUNCEMENT_IMAGE_UNAVAILABLE'; END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(doc->'actions') LOOP
   IF item->>'kind'='topic' AND NOT EXISTS(SELECT 1 FROM categories WHERE category_key=item->>'target' AND public_category_available(category_key)) THEN RAISE EXCEPTION 'ANNOUNCEMENT_ACTION_UNAVAILABLE'; END IF;
   IF item->>'kind'='tournament' AND NOT EXISTS(SELECT 1 FROM tournaments WHERE id=(item->>'target')::uuid) THEN RAISE EXCEPTION 'ANNOUNCEMENT_ACTION_UNAVAILABLE'; END IF;
   IF item->>'kind'='season' AND NOT EXISTS(SELECT 1 FROM seasons WHERE id=(item->>'target')::uuid AND removed_from_app_at IS NULL) THEN RAISE EXCEPTION 'ANNOUNCEMENT_ACTION_UNAVAILABLE'; END IF;
 END LOOP;
 END IF;
 IF a.id IS NULL THEN
   INSERT INTO announcements(id,draft,created_by,updated_by) VALUES(target,doc,actor,actor) RETURNING * INTO a;
 ELSE
   UPDATE announcements SET draft=doc,revision=revision+1,updated_by=actor,updated_at=now() WHERE id=target RETURNING * INTO a;
 END IF;
 IF op='publish' THEN
   UPDATE announcements SET published=doc,published_revision=revision,published_at=coalesce(published_at,now()),withdrawn=false WHERE id=target RETURNING * INTO a;
 ELSIF op='withdraw' THEN
   UPDATE announcements SET withdrawn=true WHERE id=target RETURNING * INTO a;
 END IF;
 INSERT INTO announcement_revisions(announcement_id,revision,operation,content,actor_id) VALUES(target,a.revision,op,doc,actor);
 result:=jsonb_build_object('id',target,'revision',a.revision,'publishedRevision',a.published_revision,'withdrawn',a.withdrawn);
 INSERT INTO announcement_operations VALUES(actor,request_id,p,result);
 RETURN result;
END $$;

CREATE FUNCTION announcement_interact(u uuid, target uuid, op text, action_index integer DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE a announcements%ROWTYPE; changed integer:=0; action jsonb;
BEGIN
 SELECT * INTO a FROM announcements WHERE id=target FOR SHARE;
 IF NOT FOUND OR NOT announcement_available(a,u,true) THEN RAISE EXCEPTION 'ANNOUNCEMENT_UNAVAILABLE'; END IF;
 IF op NOT IN('view','dismiss','popup','click') THEN RAISE EXCEPTION 'ANNOUNCEMENT_INVALID'; END IF;
 IF op='click' AND (NOT announcement_available(a,u,false) OR action_index IS NULL OR action_index<0 OR action_index>=jsonb_array_length(a.published->'actions')) THEN RAISE EXCEPTION 'ANNOUNCEMENT_ACTION_UNAVAILABLE'; END IF;
 IF op='click' THEN
   action:=a.published->'actions'->action_index;
   IF action->>'kind'='topic' AND NOT EXISTS(SELECT 1 FROM categories WHERE category_key=action->>'target' AND public_category_available(category_key)) THEN RAISE EXCEPTION 'ANNOUNCEMENT_ACTION_UNAVAILABLE'; END IF;
   IF action->>'kind'='tournament' AND NOT EXISTS(SELECT 1 FROM tournaments WHERE id=(action->>'target')::uuid) THEN RAISE EXCEPTION 'ANNOUNCEMENT_ACTION_UNAVAILABLE'; END IF;
   IF action->>'kind'='season' AND NOT EXISTS(SELECT 1 FROM seasons WHERE id=(action->>'target')::uuid AND removed_from_app_at IS NULL) THEN RAISE EXCEPTION 'ANNOUNCEMENT_ACTION_UNAVAILABLE'; END IF;
 END IF;
 IF op='popup' AND (NOT announcement_available(a,u,false) OR NOT coalesce((a.published->>'popup')::boolean,false)) THEN RETURN jsonb_build_object('claimed',false); END IF;
 INSERT INTO announcement_states(announcement_id,user_id) VALUES(target,u) ON CONFLICT DO NOTHING;
 IF op='popup' THEN
   UPDATE announcement_states SET popup_at=now() WHERE announcement_id=target AND user_id=u AND popup_at IS NULL AND viewed_at IS NULL AND dismissed_at IS NULL;
   GET DIAGNOSTICS changed=ROW_COUNT;
 ELSIF op='view' THEN
   UPDATE announcement_states SET viewed_at=coalesce(viewed_at,now()) WHERE announcement_id=target AND user_id=u;
 ELSIF op='dismiss' THEN
   UPDATE announcement_states SET dismissed_at=coalesce(dismissed_at,now()) WHERE announcement_id=target AND user_id=u;
 ELSIF op='click' THEN
   UPDATE announcement_states SET clicked_at=coalesce(clicked_at,now()),viewed_at=coalesce(viewed_at,now()) WHERE announcement_id=target AND user_id=u;
 END IF;
 RETURN jsonb_build_object('ok',true,'claimed',changed=1,'action',CASE WHEN op='click' THEN a.published->'actions'->action_index ELSE NULL END);
END $$;
