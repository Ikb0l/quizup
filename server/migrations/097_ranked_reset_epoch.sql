-- One cluster-visible ranked maintenance epoch. The storage trigger serializes
-- rating commits with activation of the barrier, including commits already in
-- flight on another Nakama node.
CREATE TABLE IF NOT EXISTS ranked_reset_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  epoch bigint NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT false,
  job_id uuid,
  history_cutoff_ms bigint NOT NULL DEFAULT 0
);
INSERT INTO ranked_reset_control(singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS ranked_reset_jobs (
  id uuid PRIMARY KEY,
  epoch bigint NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('in_progress','retryable_failure','completed')),
  stage text NOT NULL CHECK (stage IN ('drain_matches','reset_players','project_players','clear_category_boards','complete')),
  reason text NOT NULL,
  requested_by uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  worker_token uuid,
  lease_until timestamptz,
  error text,
  failing_step text,
  players_total integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ranked_reset_targets (
  job_id uuid NOT NULL REFERENCES ranked_reset_jobs(id),
  user_id uuid NOT NULL,
  processed boolean NOT NULL DEFAULT false,
  projected boolean NOT NULL DEFAULT false,
  PRIMARY KEY(job_id,user_id)
);
CREATE INDEX IF NOT EXISTS ranked_reset_targets_work ON ranked_reset_targets(job_id,processed,projected,user_id);
CREATE TABLE IF NOT EXISTS ranked_reset_boards (
  job_id uuid NOT NULL REFERENCES ranked_reset_jobs(id),
  board_id text NOT NULL,
  completed boolean NOT NULL DEFAULT false,
  PRIMARY KEY(job_id,board_id)
);

CREATE OR REPLACE FUNCTION guard_ranked_rating_during_reset() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE control_row ranked_reset_control%ROWTYPE;
BEGIN
  IF NEW.collection <> 'player_data' OR NEW.key NOT IN ('global_mmr','category_mmr') THEN RETURN NEW; END IF;
  SELECT * INTO control_row FROM ranked_reset_control WHERE singleton FOR SHARE;
  IF control_row.active AND current_setting('bk.ranked_reset_job',true) IS DISTINCT FROM control_row.job_id::text THEN
    RAISE EXCEPTION 'RANKED_RESET_MAINTENANCE';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_ranked_rating_during_reset ON storage;
CREATE TRIGGER guard_ranked_rating_during_reset BEFORE INSERT OR UPDATE ON storage
  FOR EACH ROW EXECUTE FUNCTION guard_ranked_rating_during_reset();

CREATE OR REPLACE FUNCTION begin_ranked_reset(p_id uuid,p_reason text,p_actor uuid,p_boards jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE c ranked_reset_control%ROWTYPE; total integer;
BEGIN
  SELECT * INTO c FROM ranked_reset_control WHERE singleton FOR UPDATE;
  IF c.active THEN RAISE EXCEPTION 'RANKED_RESET_ALREADY_ACTIVE'; END IF;
  IF EXISTS (SELECT 1 FROM game_config WHERE config_key='ranked_reset_job'
    AND config_value->>'status' IN ('pending','in_progress','failed')) THEN
    RAISE EXCEPTION 'LEGACY_RANKED_RESET_REQUIRES_RECONCILIATION';
  END IF;
  UPDATE ranked_reset_control SET epoch=c.epoch+1,active=true,job_id=p_id,
    history_cutoff_ms=(extract(epoch FROM clock_timestamp())*1000)::bigint WHERE singleton;
  -- A reward claimed in the previous epoch must not arrive after ratings are
  -- reset. Preserve the claim as evidence instead of deleting it.
  UPDATE tournament_reward_claims claim SET grant_status='void_reset'
    FROM tournaments tournament
    WHERE claim.tournament_id=tournament.id AND claim.reward_type='mmr_bonus'
      AND claim.grant_status='pending'
      AND (extract(epoch FROM tournament.tournament_start)*1000)::bigint
        < (SELECT history_cutoff_ms FROM ranked_reset_control WHERE singleton);
  INSERT INTO ranked_reset_jobs(id,epoch,status,stage,reason,requested_by)
    VALUES(p_id,c.epoch+1,'in_progress','drain_matches',p_reason,p_actor);
  INSERT INTO ranked_reset_targets(job_id,user_id)
    SELECT p_id,user_id FROM storage WHERE collection='player_data' AND key='global_mmr';
  GET DIAGNOSTICS total = ROW_COUNT;
  UPDATE ranked_reset_jobs SET players_total=total WHERE id=p_id;
  INSERT INTO ranked_reset_boards(job_id,board_id)
    SELECT p_id,value FROM jsonb_array_elements_text(p_boards) AS value ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('jobId',p_id,'epoch',c.epoch+1,'playersTotal',total);
END $$;

CREATE OR REPLACE FUNCTION claim_ranked_reset(p_id uuid,p_token uuid) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ranked_reset_jobs SET worker_token=p_token,lease_until=now()+interval '45 seconds',
    status='in_progress',error=NULL,failing_step=NULL,updated_at=now()
  WHERE id=p_id AND status IN ('in_progress','retryable_failure')
    AND (worker_token IS NULL OR lease_until < now());
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION assert_ranked_reset_owner(p_id uuid,p_token uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  -- Hold the job row through the caller's checkpoint transaction; a lease
  -- takeover cannot pass between validation and the canonical write.
  PERFORM 1 FROM ranked_reset_jobs WHERE id=p_id FOR UPDATE;
  IF NOT EXISTS (SELECT 1 FROM ranked_reset_jobs WHERE id=p_id AND worker_token=p_token AND lease_until>now()
    AND status='in_progress') THEN RAISE EXCEPTION 'RANKED_RESET_LEASE_LOST'; END IF;
END $$;

CREATE OR REPLACE FUNCTION set_ranked_reset_stage(p_id uuid,p_token uuid,p_stage text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_ranked_reset_owner(p_id,p_token);
  UPDATE ranked_reset_jobs SET stage=p_stage,updated_at=now() WHERE id=p_id;
END $$;

CREATE OR REPLACE FUNCTION apply_ranked_reset_batch(p_id uuid,p_token uuid,p_limit integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE target uuid; processed_count integer:=0; next_value jsonb;
BEGIN
  PERFORM assert_ranked_reset_owner(p_id,p_token);
  PERFORM set_config('bk.ranked_reset_job',p_id::text,true);
  FOR target IN SELECT user_id FROM ranked_reset_targets WHERE job_id=p_id AND NOT processed
    ORDER BY user_id LIMIT LEAST(GREATEST(p_limit,1),100) FOR UPDATE
  LOOP
    SELECT COALESCE(value,'{}'::jsonb) || jsonb_build_object(
      'mmr',1000,'rd',350,'volatility',0.06,'gamesPlayed',0,'wins',0,'losses',0,
      'draws',0,'rankTier','bronze','peakMmr',1000)
      INTO next_value FROM storage WHERE collection='player_data' AND key='global_mmr' AND user_id=target;
    IF next_value IS NOT NULL THEN
      UPDATE storage SET value=next_value,version=md5(next_value::text),update_time=now()
      WHERE collection='player_data' AND key='global_mmr' AND user_id=target;
    END IF;
    UPDATE storage SET value='{}'::jsonb,version=md5('{}'),update_time=now()
      WHERE collection='player_data' AND key='category_mmr' AND user_id=target;
    UPDATE ranked_reset_targets SET processed=true WHERE job_id=p_id AND user_id=target;
    processed_count:=processed_count+1;
  END LOOP;
  UPDATE ranked_reset_jobs SET updated_at=now() WHERE id=p_id;
  RETURN processed_count;
END $$;

CREATE OR REPLACE FUNCTION mark_ranked_reset_projected(p_id uuid,p_token uuid,p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_ranked_reset_owner(p_id,p_token);
  UPDATE ranked_reset_targets SET projected=true WHERE job_id=p_id AND user_id=p_user AND processed;
  IF NOT FOUND THEN RAISE EXCEPTION 'RANKED_RESET_TARGET_NOT_READY'; END IF;
END $$;

CREATE OR REPLACE FUNCTION mark_ranked_reset_board(p_id uuid,p_token uuid,p_board text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_ranked_reset_owner(p_id,p_token);
  UPDATE ranked_reset_boards SET completed=true WHERE job_id=p_id AND board_id=p_board;
  IF NOT FOUND THEN RAISE EXCEPTION 'RANKED_RESET_BOARD_MISSING'; END IF;
END $$;

CREATE OR REPLACE FUNCTION release_ranked_reset(p_id uuid,p_token uuid,p_error text,p_step text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  UPDATE ranked_reset_jobs SET worker_token=NULL,lease_until=NULL,
    status=CASE WHEN p_error IS NULL THEN status ELSE 'retryable_failure' END,
    error=p_error,failing_step=p_step,updated_at=now()
  WHERE id=p_id AND worker_token=p_token;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION finish_ranked_reset(p_id uuid,p_token uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM assert_ranked_reset_owner(p_id,p_token);
  -- Recheck the physical leaderboard rows at the release boundary. A daily
  -- reset or an external write after an earlier checkpoint reopens that target.
  UPDATE ranked_reset_targets target SET projected=false
  WHERE target.job_id=p_id AND target.projected AND (
    CASE WHEN EXISTS (SELECT 1 FROM storage s WHERE s.collection='player_data'
      AND s.key='global_mmr' AND s.user_id=target.user_id)
      THEN (SELECT count(*) FROM leaderboard_record r WHERE r.owner_id=target.user_id
        AND r.leaderboard_id IN ('global_mmr','daily_mmr','weekly_mmr','monthly_mmr')
        AND r.score=1000) <> 4
      ELSE EXISTS (SELECT 1 FROM leaderboard_record r WHERE r.owner_id=target.user_id
        AND r.leaderboard_id IN ('global_mmr','daily_mmr','weekly_mmr','monthly_mmr'))
    END);
  IF FOUND THEN
    UPDATE ranked_reset_jobs SET stage='project_players',updated_at=now() WHERE id=p_id;
    RETURN;
  END IF;
  UPDATE ranked_reset_boards board SET completed=false
    WHERE board.job_id=p_id AND board.completed AND EXISTS
      (SELECT 1 FROM leaderboard_record r WHERE r.leaderboard_id=board.board_id);
  IF FOUND THEN
    UPDATE ranked_reset_jobs SET stage='clear_category_boards',updated_at=now() WHERE id=p_id;
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM ranked_reset_targets WHERE job_id=p_id AND (NOT processed OR NOT projected))
    OR EXISTS (SELECT 1 FROM ranked_reset_boards WHERE job_id=p_id AND NOT completed) THEN
    RAISE EXCEPTION 'RANKED_RESET_PROJECTIONS_PENDING';
  END IF;
  UPDATE ranked_reset_jobs SET status='completed',stage='complete',completed_at=now(),
    updated_at=now(),worker_token=NULL,lease_until=NULL,error=NULL,failing_step=NULL WHERE id=p_id;
  UPDATE ranked_reset_control SET active=false WHERE singleton AND job_id=p_id;
END $$;
