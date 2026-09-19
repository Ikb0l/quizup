-- Topic discussions are independent of gameplay, friendship and private messages.
CREATE TABLE community_policy (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 write_enabled boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1,
 limits jsonb NOT NULL DEFAULT '{"postLength":4000,"titleLength":120,"commentLength":1000,"trustAgeHours":24,"trustMatches":3,"postsPerTenMinutes":3,"postsPerDay":20,"untrustedPostsPerDay":2,"commentsPerMinute":3,"commentsPerDay":100,"untrustedCommentsPerDay":10,"reactionsPerMinute":60,"reportsPerDay":10}'
);
INSERT INTO community_policy(singleton) VALUES(true);
CREATE TABLE community_topics (
 id uuid PRIMARY KEY, category_id uuid UNIQUE REFERENCES categories(id) ON DELETE SET NULL,
 name text NOT NULL, category_key text NOT NULL, active boolean NOT NULL,
 enabled boolean NOT NULL DEFAULT true, approval_required boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1
);
INSERT INTO community_topics(id,category_id,name,category_key,active) SELECT id,id,name,category_key,is_active FROM categories;
CREATE OR REPLACE FUNCTION community_sync_topic() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN UPDATE community_topics SET active=false,revision=revision+1 WHERE id=OLD.id; RETURN OLD; END IF;
 INSERT INTO community_topics(id,category_id,name,category_key,active) VALUES(NEW.id,NEW.id,NEW.name,NEW.category_key,NEW.is_active)
 ON CONFLICT(id) DO UPDATE SET category_id=EXCLUDED.category_id,name=EXCLUDED.name,category_key=EXCLUDED.category_key,active=EXCLUDED.active,revision=community_topics.revision+1;
 RETURN NEW;
END $$;
CREATE TRIGGER community_topic_sync AFTER INSERT OR UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION community_sync_topic();
CREATE TRIGGER community_topic_archive BEFORE DELETE ON categories FOR EACH ROW EXECUTE FUNCTION community_sync_topic();
CREATE TABLE community_accounts (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, revision integer NOT NULL DEFAULT 0,
 restricted boolean NOT NULL DEFAULT false, restricted_until timestamptz, restriction_reason text NOT NULL DEFAULT '',
 trust_override boolean, admin_revision integer NOT NULL DEFAULT 0,
 discoverable boolean NOT NULL DEFAULT false, onboarding_complete boolean NOT NULL DEFAULT false,
 notifications jsonb NOT NULL DEFAULT '{"comments":true,"replies":true,"moderation":true}'
);
CREATE TABLE community_interests (
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,topic_id uuid NOT NULL REFERENCES community_topics(id),PRIMARY KEY(user_id,topic_id)
);
CREATE TABLE community_content (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),kind text NOT NULL CHECK(kind IN('post','comment')),
 topic_id uuid NOT NULL REFERENCES community_topics(id),author_id uuid REFERENCES users(id) ON DELETE SET NULL,
 post_id uuid REFERENCES community_content(id) ON DELETE CASCADE,root_id uuid REFERENCES community_content(id) ON DELETE CASCADE,
 reply_to_id uuid REFERENCES community_content(id) ON DELETE SET NULL,
 revision integer NOT NULL DEFAULT 1,public_revision integer,pending_revision integer,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','published','rejected','removed','deleted')),
 pinned boolean NOT NULL DEFAULT false,locked boolean NOT NULL DEFAULT false,moderation_reason text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),published_at timestamptz,edited_at timestamptz,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((kind='post' AND post_id IS NULL AND root_id IS NULL AND reply_to_id IS NULL) OR(kind='comment' AND post_id IS NOT NULL)),
 CHECK(NOT pinned OR kind='post'), CHECK(public_revision IS NULL OR public_revision<=revision),CHECK(pending_revision IS NULL OR pending_revision<=revision)
);
CREATE TABLE community_revisions (
 content_id uuid NOT NULL REFERENCES community_content(id) ON DELETE CASCADE,revision integer NOT NULL,
 title text NOT NULL DEFAULT '' CHECK(length(title)<=120),body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 4000),
 language text NOT NULL DEFAULT 'und' CHECK(language IN('en','uz','und')),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(content_id,revision)
);
CREATE FUNCTION community_immutable_revision() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'COMMUNITY_IMMUTABLE_REVISION'; END $$;
CREATE TRIGGER community_revision_immutable BEFORE UPDATE ON community_revisions FOR EACH ROW EXECUTE FUNCTION community_immutable_revision();
CREATE INDEX community_feed ON community_content(published_at DESC,id DESC) WHERE kind='post' AND status='published';
CREATE INDEX community_topic_feed ON community_content(topic_id,published_at DESC,id DESC) WHERE kind='post' AND status='published';
CREATE INDEX community_author_feed ON community_content(author_id,created_at DESC,id DESC) WHERE kind='post';
CREATE INDEX community_comments ON community_content(post_id,root_id,created_at,id) WHERE kind='comment';
CREATE INDEX community_pending ON community_content(created_at DESC,id DESC) WHERE pending_revision IS NOT NULL;
CREATE INDEX community_revision_search ON community_revisions USING gin(to_tsvector('simple',title||' '||body));
CREATE TABLE community_reactions (
 content_id uuid REFERENCES community_content(id) ON DELETE CASCADE,user_id uuid REFERENCES users(id) ON DELETE CASCADE,
 reaction text NOT NULL CHECK(reaction IN('like','helpful','celebrate')),PRIMARY KEY(content_id,user_id)
);
CREATE TABLE community_bookmarks (user_id uuid REFERENCES users(id) ON DELETE CASCADE,post_id uuid REFERENCES community_content(id) ON DELETE CASCADE,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(user_id,post_id));
CREATE TABLE community_hides (user_id uuid REFERENCES users(id) ON DELETE CASCADE,post_id uuid REFERENCES community_content(id) ON DELETE CASCADE,PRIMARY KEY(user_id,post_id));
CREATE TABLE community_author_mutes (user_id uuid REFERENCES users(id) ON DELETE CASCADE,author_id uuid REFERENCES users(id) ON DELETE CASCADE,PRIMARY KEY(user_id,author_id),CHECK(user_id<>author_id));
CREATE TABLE community_topic_mutes (user_id uuid REFERENCES users(id) ON DELETE CASCADE,topic_id uuid REFERENCES community_topics(id),PRIMARY KEY(user_id,topic_id));
CREATE TABLE community_receipts (
 actor_id uuid REFERENCES users(id) ON DELETE CASCADE,request_id uuid NOT NULL,operation text NOT NULL,request_hash text NOT NULL,response jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(actor_id,request_id)
);
CREATE TABLE community_rate_buckets (user_id uuid REFERENCES users(id) ON DELETE CASCADE,bucket text NOT NULL,start_at timestamptz NOT NULL,attempts integer NOT NULL,PRIMARY KEY(user_id,bucket,start_at));
CREATE TABLE community_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,actor_id uuid REFERENCES users(id) ON DELETE SET NULL,content_id uuid REFERENCES community_content(id) ON DELETE SET NULL,
 subject_id uuid,operation text NOT NULL,reason text NOT NULL,request_id uuid NOT NULL,before_value jsonb,after_value jsonb,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX community_audit_content ON community_audit(content_id,created_at DESC);
CREATE TABLE community_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_key text NOT NULL UNIQUE,recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 actor_id uuid REFERENCES users(id) ON DELETE SET NULL,content_id uuid REFERENCES community_content(id) ON DELETE CASCADE,
 post_id uuid REFERENCES community_content(id) ON DELETE CASCADE,kind text NOT NULL CHECK(kind IN('comments','replies','moderation')),
 delivered_at timestamptz,skipped boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX community_outbox_pending ON community_outbox(created_at,id) WHERE delivered_at IS NULL;
ALTER TABLE moderation_report_reasons DROP CONSTRAINT moderation_report_reasons_kind_check;
ALTER TABLE moderation_report_reasons ADD CONSTRAINT moderation_report_reasons_kind_check CHECK(kind IN('question','player','community_post','community_comment'));
ALTER TABLE moderation_reports DROP CONSTRAINT moderation_reports_kind_check;
ALTER TABLE moderation_reports ADD CONSTRAINT moderation_reports_kind_check CHECK(kind IN('question','player','community_post','community_comment'));
INSERT INTO moderation_report_reasons(kind,code,label_en,label_uz,sort_order)
 SELECT k,code,en,uz,ord FROM unnest(ARRAY['community_post','community_comment']) k CROSS JOIN (VALUES
 ('spam','Spam','Spam',10),('harassment','Harassment','Haqorat yoki ta’qib',20),('inappropriate','Inappropriate content','Nomaqbul mazmun',30),('other','Something else','Boshqa sabab',40)) reasons(code,en,uz,ord);
-- One dedicated inbox type; content bodies never enter notification previews.
DO $$ DECLARE definition text; BEGIN
 SELECT pg_get_constraintdef(oid) INTO definition FROM pg_constraint WHERE conrelid='notifications'::regclass AND conname='notifications_type_check';
 ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
 EXECUTE 'ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK ('||substring(definition FROM 8 FOR length(definition)-8)||' OR type=''community'')';
END $$;
CREATE UNIQUE INDEX notifications_community_event ON notifications(user_id,(data->>'communityEventId')) WHERE type='community';
