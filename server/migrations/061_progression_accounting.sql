CREATE OR REPLACE FUNCTION progression_safe_counters(p_value jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_typeof(p_value)='object' AND COALESCE((SELECT bool_and(jsonb_typeof(value)='number' AND value::text ~ '^[0-9]+$' AND CASE WHEN value::text ~ '^[0-9]+$' THEN value::text::numeric<=9007199254740991 ELSE false END) FROM jsonb_each(p_value)),true)
$$;
CREATE TABLE IF NOT EXISTS progression_accounts (
 epoch_id text NOT NULL,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 xp bigint NOT NULL DEFAULT 0 CHECK(xp BETWEEN 0 AND 9007199254740991),revision bigint NOT NULL DEFAULT 0 CHECK(revision BETWEEN 0 AND 9007199254740991),
 capture_sequence bigint NOT NULL DEFAULT 0 CHECK(capture_sequence BETWEEN 0 AND 9007199254740991),applied_sequence bigint NOT NULL DEFAULT 0 CHECK(applied_sequence BETWEEN 0 AND 9007199254740991),
 counters jsonb NOT NULL DEFAULT '{}' CHECK(progression_safe_counters(counters)),selections jsonb NOT NULL DEFAULT '{"titleId":null,"frameId":null,"coverId":null,"showcaseIds":[]}',
 preferences jsonb NOT NULL DEFAULT '{"showPublicProgression":true,"topicProgressVisibility":"friends","achievementCollectionVisibility":"friends","celebrationsEnabled":true,"achievementNotifications":true}',
 enrolled_at timestamptz NOT NULL DEFAULT now(),enrolled boolean NOT NULL DEFAULT true,status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','held')),
 PRIMARY KEY(epoch_id,user_id)
);
CREATE TABLE IF NOT EXISTS progression_topics (
 epoch_id text NOT NULL,user_id uuid NOT NULL,topic_id uuid NOT NULL REFERENCES progression_topic_identity(id),
 xp bigint NOT NULL DEFAULT 0 CHECK(xp BETWEEN 0 AND 9007199254740991),revision bigint NOT NULL DEFAULT 0,last_activity_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(epoch_id,user_id,topic_id),FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS progression_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),epoch_id text NOT NULL,user_id uuid NOT NULL,sequence bigint NOT NULL,
 source_kind text NOT NULL CHECK(source_kind IN ('match_completed','tournament_completed','admin_correction','catalogue_reconciliation')),
 logical_source_id text NOT NULL CHECK(length(logical_source_id) BETWEEN 1 AND 200),match_id text,
 rules_version text NOT NULL,catalogue_version text NOT NULL,completed_at_ms bigint NOT NULL,
 reward_day date NOT NULL,source_hash text NOT NULL,facts jsonb NOT NULL CHECK(octet_length(facts::text)<=1048576),
 eligible boolean NOT NULL DEFAULT true,status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','applied','ineligible','review_required')),
 attempts integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),last_error text,
 captured_at timestamptz NOT NULL DEFAULT now(),applied_at timestamptz,receipt jsonb,evidence jsonb NOT NULL DEFAULT '{}',
 invalidated boolean NOT NULL DEFAULT false,correction_source_id uuid,acknowledged_at timestamptz,
 UNIQUE(epoch_id,user_id,source_kind,logical_source_id),UNIQUE(epoch_id,user_id,sequence),
 FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE,
 FOREIGN KEY(rules_version,catalogue_version) REFERENCES progression_releases
);
CREATE INDEX IF NOT EXISTS progression_sources_pending ON progression_sources(next_attempt_at,id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS progression_sources_owner_cursor ON progression_sources(user_id,epoch_id,sequence DESC);
CREATE INDEX IF NOT EXISTS progression_sources_match ON progression_sources(user_id,match_id);
CREATE TABLE IF NOT EXISTS progression_ledger (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,source_id uuid NOT NULL REFERENCES progression_sources ON DELETE CASCADE,
 epoch_id text NOT NULL,user_id uuid NOT NULL,component text NOT NULL,line integer NOT NULL,scope text NOT NULL CHECK(scope IN ('overall','topic')),
 topic_id uuid REFERENCES progression_topic_identity(id),item_id text,requested bigint NOT NULL,granted bigint NOT NULL,
 correction_of uuid REFERENCES progression_sources ON DELETE CASCADE,created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((scope='overall' AND topic_id IS NULL) OR (scope='topic' AND topic_id IS NOT NULL)),
 UNIQUE(source_id,scope,line),FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS progression_ledger_owner ON progression_ledger(epoch_id,user_id,scope,topic_id);
CREATE TABLE IF NOT EXISTS progression_user_items (
 epoch_id text NOT NULL,user_id uuid NOT NULL,item_id text NOT NULL,last_credited_at_ms bigint NOT NULL,
 first_incorrect_at_ms bigint,corrected boolean NOT NULL DEFAULT false,last_source_id uuid NOT NULL REFERENCES progression_sources ON DELETE CASCADE,
 PRIMARY KEY(epoch_id,user_id,item_id),FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS progression_daily (
 epoch_id text NOT NULL,user_id uuid NOT NULL,reward_day date NOT NULL,
 earned bigint NOT NULL DEFAULT 0 CHECK(earned>=0),secondary_earned bigint NOT NULL DEFAULT 0 CHECK(secondary_earned>=0),
 fresh_attempts bigint NOT NULL DEFAULT 0,fresh_correct bigint NOT NULL DEFAULT 0,qualified boolean NOT NULL DEFAULT false,bonus_processed boolean NOT NULL DEFAULT false,
 PRIMARY KEY(epoch_id,user_id,reward_day),FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS progression_opponent_daily (
 epoch_id text NOT NULL,user_id uuid NOT NULL,opponent_id text NOT NULL,reward_day date NOT NULL,encounters integer NOT NULL DEFAULT 0,
 PRIMARY KEY(epoch_id,user_id,opponent_id,reward_day),FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS progression_achievements (
 epoch_id text NOT NULL,user_id uuid NOT NULL,achievement_id text NOT NULL,earned_at timestamptz NOT NULL DEFAULT now(),
 source_id uuid NOT NULL REFERENCES progression_sources ON DELETE CASCADE,catalogue_version text NOT NULL,valid boolean NOT NULL DEFAULT true,
 PRIMARY KEY(epoch_id,user_id,achievement_id),FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS progression_entitlement_grants (
 epoch_id text NOT NULL,user_id uuid NOT NULL,instance_id text NOT NULL,definition_id text NOT NULL,topic_id uuid REFERENCES progression_topic_identity(id),
 grant_key text NOT NULL,source_id uuid NOT NULL REFERENCES progression_sources ON DELETE CASCADE,
 granted_at timestamptz NOT NULL DEFAULT now(),valid boolean NOT NULL DEFAULT true,
 PRIMARY KEY(epoch_id,user_id,instance_id,grant_key),FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS progression_owned ON progression_entitlement_grants(epoch_id,user_id,instance_id) WHERE valid;
CREATE TABLE IF NOT EXISTS progression_delivery_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),epoch_id text NOT NULL,user_id uuid NOT NULL,source_id uuid NOT NULL UNIQUE REFERENCES progression_sources ON DELETE CASCADE,
 revision bigint NOT NULL,payload jsonb NOT NULL,attempts integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz,last_error text,created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(epoch_id,user_id) REFERENCES progression_accounts ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS progression_delivery_pending ON progression_delivery_outbox(next_attempt_at,id) WHERE delivered_at IS NULL;
CREATE TABLE IF NOT EXISTS progression_mutations (
 actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,request_id text NOT NULL CHECK(length(request_id) BETWEEN 8 AND 100),
 operation text NOT NULL,subject_user_id uuid REFERENCES users(id) ON DELETE CASCADE,request_hash text NOT NULL,response jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(actor_id,request_id)
);
CREATE TABLE IF NOT EXISTS progression_admin_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor_id uuid REFERENCES users(id) ON DELETE SET NULL,user_id uuid REFERENCES users(id) ON DELETE CASCADE,
 operation text NOT NULL,request_id text NOT NULL,reason text NOT NULL DEFAULT '',data jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS progression_runner_health (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),last_run_at timestamptz,summary jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO progression_runner_health(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION progression_guard_source() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['status','attempts','next_attempt_at','last_error','applied_at','receipt','evidence','invalidated','correction_source_id','acknowledged_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','attempts','next_attempt_at','last_error','applied_at','receipt','evidence','invalidated','correction_source_id','acknowledged_at']) THEN RAISE EXCEPTION 'IMMUTABLE_SOURCE'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS progression_source_immutable ON progression_sources;
CREATE TRIGGER progression_source_immutable BEFORE UPDATE ON progression_sources FOR EACH ROW EXECUTE FUNCTION progression_guard_source();
CREATE OR REPLACE FUNCTION progression_guard_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'IMMUTABLE_LEDGER'; END $$;
DROP TRIGGER IF EXISTS progression_ledger_immutable ON progression_ledger;
CREATE TRIGGER progression_ledger_immutable BEFORE UPDATE ON progression_ledger FOR EACH ROW EXECUTE FUNCTION progression_guard_ledger();
-- Development/upgrade reruns remain additive while staged runtime versions coexist.
ALTER TABLE progression_accounts ADD COLUMN IF NOT EXISTS enrolled boolean NOT NULL DEFAULT true;
ALTER TABLE progression_topics ADD COLUMN IF NOT EXISTS last_activity_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE progression_sources ADD COLUMN IF NOT EXISTS eligible boolean NOT NULL DEFAULT true;
ALTER TABLE progression_mutations ADD COLUMN IF NOT EXISTS subject_user_id uuid REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE progression_ledger DROP CONSTRAINT IF EXISTS progression_ledger_correction_of_fkey;
ALTER TABLE progression_ledger ADD CONSTRAINT progression_ledger_correction_of_fkey FOREIGN KEY(correction_of) REFERENCES progression_sources ON DELETE CASCADE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='progression_accounts'::regclass AND conname='progression_accounts_counters_check') THEN
  ALTER TABLE progression_accounts ADD CONSTRAINT progression_accounts_counters_check CHECK(progression_safe_counters(counters));
 END IF;
END $$;

CREATE INDEX IF NOT EXISTS progression_owner_pending ON progression_sources(epoch_id,user_id,status) WHERE status IN ('pending','review_required');
CREATE INDEX IF NOT EXISTS progression_owner_unseen ON progression_sources(epoch_id,user_id) WHERE acknowledged_at IS NULL AND status='applied' AND jsonb_array_length(COALESCE(receipt->'unlocks','[]'))>0;
