-- Additive v2 competition domain; legacy seasons/ratings stay untouched.
ALTER TABLE seasons ADD COLUMN schema_version integer NOT NULL DEFAULT 0 CHECK(schema_version IN(0,1));
ALTER TABLE seasons ADD COLUMN lifecycle text NOT NULL DEFAULT 'archived' CHECK(lifecycle IN('draft','scheduled','active','settling','finalized','archived','cancelled'));
ALTER TABLE seasons ADD COLUMN revision bigint NOT NULL DEFAULT 0;
ALTER TABLE seasons ADD COLUMN rules_revision integer NOT NULL DEFAULT 0;
ALTER TABLE seasons ADD COLUMN presentation_revision integer NOT NULL DEFAULT 0;
ALTER TABLE seasons ADD COLUMN actual_starts_at timestamptz;
ALTER TABLE seasons ADD COLUMN settles_by timestamptz;
ALTER TABLE seasons ADD COLUMN admissions_paused boolean NOT NULL DEFAULT false;
ALTER TABLE seasons ADD COLUMN pause_reason text;
ALTER TABLE seasons ADD COLUMN predecessor_id uuid REFERENCES seasons(id);
ALTER TABLE seasons ADD COLUMN outcome_revision integer NOT NULL DEFAULT 0;
ALTER TABLE seasons ADD COLUMN evidence_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE seasons ADD COLUMN delivery_state text NOT NULL DEFAULT 'pending' CHECK(delivery_state IN('pending','running','complete','review'));
ALTER TABLE seasons ADD COLUMN cancellation_reason text;
ALTER TABLE seasons ADD CONSTRAINT season_v2_dates CHECK(schema_version=0 OR end_date>start_date);
CREATE UNIQUE INDEX season_one_admitting_slot ON seasons((1)) WHERE schema_version=1 AND lifecycle='active';
CREATE TABLE season_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),admissions_enabled boolean NOT NULL DEFAULT false,
 application_enabled boolean NOT NULL DEFAULT false,grants_enabled boolean NOT NULL DEFAULT false,
 delivery_enabled boolean NOT NULL DEFAULT false,ui_enabled boolean NOT NULL DEFAULT false,
 publication_enabled boolean NOT NULL DEFAULT false,worker_heartbeat_at timestamptz,
 revision bigint NOT NULL DEFAULT 0,updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO season_control(singleton) VALUES(true);
CREATE TABLE season_competition_slot(id text PRIMARY KEY CHECK(id='main'),updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO season_competition_slot(id) VALUES('main');
CREATE TABLE season_rule_revisions (
 season_id uuid NOT NULL REFERENCES seasons(id),revision integer NOT NULL CHECK(revision>0),rules jsonb NOT NULL,
 rules_hash text NOT NULL,dependency_manifest jsonb NOT NULL DEFAULT '{}',dependency_hash text,
 published_at timestamptz,published_by uuid,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(season_id,revision)
);
CREATE FUNCTION season_rules_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR OLD.published_at IS NOT NULL THEN RAISE EXCEPTION 'SEASON_IMMUTABLE_RULES'; END IF;RETURN NEW;END $$;
CREATE TRIGGER season_rules_immutable BEFORE UPDATE OR DELETE ON season_rule_revisions FOR EACH ROW EXECUTE FUNCTION season_rules_immutable();
CREATE TABLE season_previews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL REFERENCES seasons(id),revision bigint NOT NULL,
 rules_hash text NOT NULL,dependency_hash text NOT NULL,document jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes'
);
CREATE INDEX season_preview_latest ON season_previews(season_id,created_at DESC);
CREATE TABLE season_seed_snapshots (
 season_id uuid NOT NULL REFERENCES seasons(id),user_id uuid NOT NULL,source_rating integer NOT NULL,
 seed_rating integer NOT NULL CHECK(seed_rating BETWEEN 0 AND 10000),source_scope text NOT NULL,
 captured_at timestamptz NOT NULL,database_snapshot text NOT NULL,PRIMARY KEY(season_id,user_id)
);
CREATE TABLE season_entries (
 season_id uuid NOT NULL REFERENCES seasons(id),user_id uuid NOT NULL,seed_rating integer NOT NULL CHECK(seed_rating BETWEEN 0 AND 10000),
 rating integer NOT NULL CHECK(rating BETWEEN 0 AND 10000),earned_peak_rating integer CHECK(earned_peak_rating BETWEEN 0 AND 10000),
 games_played integer NOT NULL DEFAULT 0 CHECK(games_played>=0),rated_games integer NOT NULL DEFAULT 0 CHECK(rated_games>=0),
 qualifying_games integer NOT NULL DEFAULT 0 CHECK(qualifying_games>=0),distinct_opponents integer NOT NULL DEFAULT 0 CHECK(distinct_opponents>=0),
 qualified_at timestamptz,eligibility text NOT NULL DEFAULT 'eligible' CHECK(eligibility IN('eligible','review','disqualified','excluded')),
 eligibility_reason text,revision bigint NOT NULL DEFAULT 0,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(season_id,user_id),
 CHECK(qualifying_games<=rated_games AND rated_games<=games_played)
);
CREATE INDEX season_entries_board ON season_entries(season_id,eligibility,rating DESC,user_id);
CREATE SEQUENCE season_admission_ordinal;
CREATE TABLE season_pair_days (
 season_id uuid NOT NULL REFERENCES seasons(id),user_low uuid NOT NULL,user_high uuid NOT NULL,utc_day date NOT NULL,
 reserved integer NOT NULL DEFAULT 0 CHECK(reserved>=0),next_ordinal integer NOT NULL DEFAULT 0,
 PRIMARY KEY(season_id,user_low,user_high,utc_day),CHECK(user_low<user_high)
);
CREATE TABLE season_match_admissions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL REFERENCES seasons(id),match_id text NOT NULL,
 user_low uuid NOT NULL,user_high uuid NOT NULL,topic_id uuid NOT NULL,ordinal bigint NOT NULL UNIQUE,
 facts_hash text NOT NULL,context jsonb NOT NULL,pair_day date NOT NULL,pair_ordinal integer,
 rated boolean NOT NULL,admitted_at timestamptz NOT NULL,started_at timestamptz,completion_deadline timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN('reserved','started','captured','applied','excluded','review','cancelled')),
 terminal_reason text,UNIQUE(season_id,match_id),UNIQUE(match_id),CHECK(user_low<user_high),CHECK(completion_deadline>admitted_at)
);
CREATE INDEX season_admission_pending ON season_match_admissions(season_id,status,ordinal);
CREATE INDEX season_admission_player_low ON season_match_admissions(season_id,user_low,ordinal);
CREATE INDEX season_admission_player_high ON season_match_admissions(season_id,user_high,ordinal);
CREATE TABLE season_result_sources (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL REFERENCES seasons(id),admission_id uuid NOT NULL UNIQUE REFERENCES season_match_admissions(id),
 match_id text NOT NULL,facts jsonb NOT NULL,facts_hash text NOT NULL,accepted_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','applied','ineligible','review')),ordinary_receipt_verified boolean NOT NULL DEFAULT false,
 retry_at timestamptz NOT NULL DEFAULT now(),attempts integer NOT NULL DEFAULT 0,last_error text,applied_at timestamptz,
 UNIQUE(season_id,match_id)
);
CREATE INDEX season_source_work ON season_result_sources(status,retry_at);
CREATE TABLE season_rating_ledger (
 id bigserial PRIMARY KEY,season_id uuid NOT NULL REFERENCES seasons(id),source_id uuid NOT NULL REFERENCES season_result_sources(id),
 user_id uuid NOT NULL,projection_revision integer NOT NULL DEFAULT 1,before_rating integer NOT NULL,after_rating integer NOT NULL,delta integer NOT NULL,
 rated boolean NOT NULL,qualified_credit boolean NOT NULL,earned_peak_rating integer,rules_revision integer NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source_id,user_id,projection_revision),CHECK(after_rating-before_rating=delta)
);
CREATE INDEX season_ledger_user ON season_rating_ledger(season_id,user_id,id);
CREATE TABLE season_opponents (
 season_id uuid NOT NULL REFERENCES seasons(id),user_id uuid NOT NULL,opponent_id uuid NOT NULL,encounters integer NOT NULL CHECK(encounters>0),
 first_at timestamptz NOT NULL,last_at timestamptz NOT NULL,PRIMARY KEY(season_id,user_id,opponent_id),CHECK(user_id<>opponent_id)
);
CREATE TABLE season_board_snapshots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL REFERENCES seasons(id),evidence_revision bigint NOT NULL,
 eligible_population integer NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '120 seconds'
);
CREATE INDEX season_board_latest ON season_board_snapshots(season_id,created_at DESC);
CREATE TABLE season_board_rows (
 snapshot_id uuid NOT NULL REFERENCES season_board_snapshots(id) ON DELETE CASCADE,user_id uuid NOT NULL,position integer NOT NULL,
 place integer NOT NULL,row_data jsonb NOT NULL,PRIMARY KEY(snapshot_id,user_id),UNIQUE(snapshot_id,position)
);
CREATE TABLE season_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL REFERENCES seasons(id),user_id uuid,match_id text,
 state text NOT NULL DEFAULT 'open' CHECK(state IN('open','released','disqualified','excluded')),reason text NOT NULL,evidence jsonb NOT NULL DEFAULT '[]',
 created_at timestamptz NOT NULL DEFAULT now(),resolved_at timestamptz,decision_reason text,actor_id uuid
);
CREATE INDEX season_case_open ON season_cases(season_id,state,created_at);
CREATE TABLE season_finalizations (
 season_id uuid NOT NULL REFERENCES seasons(id),revision integer NOT NULL,snapshot_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,cutoff_at timestamptz NOT NULL,
 evidence_watermark bigint NOT NULL,evidence_count integer NOT NULL,evidence_hash text NOT NULL,rules_hash text NOT NULL,
 qualified_field integer NOT NULL,published_at timestamptz NOT NULL DEFAULT now(),correction_notice text,
 PRIMARY KEY(season_id,revision)
);
CREATE TABLE season_outcomes (
 season_id uuid NOT NULL,user_id uuid NOT NULL,revision integer NOT NULL,place integer,rating integer NOT NULL,
 earned_peak_rating integer,games_played integer NOT NULL,rated_games integer NOT NULL,qualifying_games integer NOT NULL,
 distinct_opponents integer NOT NULL,eligibility text NOT NULL,qualified boolean NOT NULL,reward_basis jsonb NOT NULL DEFAULT '[]',
 PRIMARY KEY(season_id,revision,user_id),FOREIGN KEY(season_id,revision) REFERENCES season_finalizations(season_id,revision)
);
CREATE INDEX season_outcome_owner ON season_outcomes(user_id,season_id,revision);
CREATE INDEX season_outcome_board ON season_outcomes(season_id,revision,place,user_id);
CREATE TABLE season_reward_entitlements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL REFERENCES seasons(id),user_id uuid NOT NULL,
 instance_id text NOT NULL,definition jsonb NOT NULL,reward_rule jsonb NOT NULL,outcome_revision integer NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN('pending','granted','revoked','review')),receipt_id uuid,
 granted_at timestamptz,acknowledged_at timestamptz,retry_at timestamptz NOT NULL DEFAULT now(),attempts integer NOT NULL DEFAULT 0,last_error text,
 UNIQUE(season_id,user_id,instance_id)
);
CREATE INDEX season_entitlement_work ON season_reward_entitlements(state,retry_at);
CREATE TABLE season_cosmetic_grants (
 entitlement_id uuid PRIMARY KEY REFERENCES season_reward_entitlements(id),user_id uuid NOT NULL,season_id uuid NOT NULL REFERENCES seasons(id),
 instance_id text NOT NULL,kind text NOT NULL CHECK(kind IN('title','frame','cover')),definition jsonb NOT NULL,valid boolean NOT NULL DEFAULT true,
 receipt_id uuid NOT NULL UNIQUE,granted_at timestamptz NOT NULL DEFAULT now(),revoked_at timestamptz,UNIQUE(user_id,instance_id)
);
CREATE INDEX season_grant_owner ON season_cosmetic_grants(user_id,valid);
CREATE TABLE season_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid REFERENCES seasons(id),kind text NOT NULL,state text NOT NULL DEFAULT 'pending',
 generation integer NOT NULL DEFAULT 0,attempts integer NOT NULL DEFAULT 0,lease_owner text,lease_expires_at timestamptz,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),checkpoint bigint NOT NULL DEFAULT 0,error text,updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(season_id,kind)
);
CREATE INDEX season_job_work ON season_jobs(state,next_attempt_at);
CREATE TABLE season_mutations (
 operation_id uuid PRIMARY KEY,actor_id uuid,season_id uuid NOT NULL REFERENCES seasons(id),request_hash text NOT NULL,
 action text NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE season_audit (
 id bigserial PRIMARY KEY,season_id uuid NOT NULL REFERENCES seasons(id),operation_id uuid NOT NULL,actor_id uuid,action text NOT NULL,
 reason text,before_data jsonb,after_data jsonb,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX season_audit_page ON season_audit(season_id,id DESC);
CREATE TABLE season_delivery_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),season_id uuid NOT NULL REFERENCES seasons(id),user_id uuid NOT NULL,event_key text NOT NULL,
 document jsonb NOT NULL,notification_id uuid,delivered_at timestamptz,push_status text NOT NULL DEFAULT 'skipped',
 attempts integer NOT NULL DEFAULT 0,retry_at timestamptz NOT NULL DEFAULT now(),last_error text,UNIQUE(season_id,user_id,event_key)
);
CREATE INDEX season_outbox_work ON season_delivery_outbox(delivered_at,retry_at);
CREATE FUNCTION season_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'SEASON_APPEND_ONLY'; END $$;
CREATE TRIGGER season_ledger_immutable BEFORE UPDATE OR DELETE ON season_rating_ledger FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TRIGGER season_finalization_immutable BEFORE UPDATE OR DELETE ON season_finalizations FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TRIGGER season_outcome_immutable BEFORE UPDATE OR DELETE ON season_outcomes FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TRIGGER season_seed_immutable BEFORE UPDATE OR DELETE ON season_seed_snapshots FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE TRIGGER season_audit_immutable BEFORE UPDATE OR DELETE ON season_audit FOR EACH ROW EXECUTE FUNCTION season_append_only();
CREATE FUNCTION season_admission_facts_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR ROW(NEW.season_id,NEW.match_id,NEW.user_low,NEW.user_high,NEW.topic_id,NEW.ordinal,NEW.facts_hash,NEW.context,NEW.pair_day,NEW.pair_ordinal,NEW.rated,NEW.admitted_at,NEW.completion_deadline)
  IS DISTINCT FROM ROW(OLD.season_id,OLD.match_id,OLD.user_low,OLD.user_high,OLD.topic_id,OLD.ordinal,OLD.facts_hash,OLD.context,OLD.pair_day,OLD.pair_ordinal,OLD.rated,OLD.admitted_at,OLD.completion_deadline)
  OR OLD.started_at IS NOT NULL AND NEW.started_at IS DISTINCT FROM OLD.started_at THEN RAISE EXCEPTION 'SEASON_IMMUTABLE_ADMISSION';END IF;RETURN NEW;END $$;
CREATE TRIGGER season_admission_facts_immutable BEFORE UPDATE OR DELETE ON season_match_admissions FOR EACH ROW EXECUTE FUNCTION season_admission_facts_immutable();
CREATE FUNCTION season_source_facts_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' OR ROW(NEW.season_id,NEW.admission_id,NEW.match_id,NEW.facts,NEW.facts_hash,NEW.accepted_at,NEW.completed_at)
  IS DISTINCT FROM ROW(OLD.season_id,OLD.admission_id,OLD.match_id,OLD.facts,OLD.facts_hash,OLD.accepted_at,OLD.completed_at) THEN RAISE EXCEPTION 'SEASON_IMMUTABLE_SOURCE';END IF;RETURN NEW;END $$;
CREATE TRIGGER season_source_facts_immutable BEFORE UPDATE OR DELETE ON season_result_sources FOR EACH ROW EXECUTE FUNCTION season_source_facts_immutable();
