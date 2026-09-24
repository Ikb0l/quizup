-- UTC telemetry begins at this cutover. Older sign-ins cannot be reconstructed.
CREATE TABLE IF NOT EXISTS analytics_pipeline_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  coverage_start_at timestamptz NOT NULL DEFAULT now(),
  coverage_start_date date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')::date,
  last_activity_at timestamptz,
  last_match_at timestamptz,
  last_retention_at timestamptz,
  last_error_at timestamptz,
  last_error text
);
INSERT INTO analytics_pipeline_state(singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS analytics_ping_state (
  user_id uuid PRIMARY KEY,
  last_ping_at timestamptz
);
ALTER TABLE user_activity_daily ALTER COLUMN session_count SET DEFAULT 0;

CREATE OR REPLACE FUNCTION record_user_activity_ping(p_user uuid, p_at timestamptz DEFAULT now())
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_prior timestamptz; v_date date; v_new_session integer; v_seconds integer;
BEGIN
  IF p_user IS NULL OR p_at IS NULL THEN RAISE EXCEPTION 'Activity ping requires user and time'; END IF;
  v_date := (p_at AT TIME ZONE 'UTC')::date;
  INSERT INTO analytics_ping_state(user_id,last_ping_at) VALUES (p_user,NULL) ON CONFLICT DO NOTHING;
  SELECT last_ping_at INTO v_prior FROM analytics_ping_state WHERE user_id=p_user FOR UPDATE;
  IF v_prior IS NOT NULL AND v_prior >= p_at THEN RETURN; END IF;
  v_new_session := CASE WHEN v_prior IS NULL OR (v_prior AT TIME ZONE 'UTC')::date <> v_date
                            OR p_at-v_prior >= interval '30 minutes' THEN 1 ELSE 0 END;
  v_seconds := CASE WHEN v_prior IS NOT NULL AND (v_prior AT TIME ZONE 'UTC')::date=v_date
                         AND p_at-v_prior <= interval '90 seconds'
                    THEN LEAST(90, GREATEST(0, floor(extract(epoch FROM p_at-v_prior))::integer)) ELSE 0 END;
  INSERT INTO user_activity_daily(user_id,activity_date,session_count,total_session_seconds,first_session_at,last_session_at)
  VALUES(p_user,v_date,1,v_seconds,p_at,p_at)
  ON CONFLICT(user_id,activity_date) DO UPDATE SET
    session_count=user_activity_daily.session_count+v_new_session,
    total_session_seconds=user_activity_daily.total_session_seconds+v_seconds,
    first_session_at=LEAST(COALESCE(user_activity_daily.first_session_at,p_at),p_at),
    last_session_at=GREATEST(COALESCE(user_activity_daily.last_session_at,p_at),p_at);
  UPDATE analytics_ping_state SET last_ping_at=p_at WHERE user_id=p_user;
  UPDATE analytics_pipeline_state SET last_activity_at=GREATEST(COALESCE(last_activity_at,p_at),p_at),
    last_error=NULL WHERE singleton=true;
END;
$$;

CREATE TABLE IF NOT EXISTS analytics_match_activity_receipts (
  history_id uuid PRIMARY KEY
);

CREATE OR REPLACE FUNCTION record_match_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO analytics_match_activity_receipts(history_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN NEW; END IF;
  INSERT INTO user_activity_daily(user_id,activity_date,session_count,matches_played,matches_won)
  SELECT u.id,(NEW.completed_at AT TIME ZONE 'UTC')::date,0,1,
    CASE WHEN NEW.winner_id=u.id THEN 1 ELSE 0 END
  FROM users u WHERE u.id IN (NEW.player1_id,NEW.player2_id)
  ON CONFLICT(user_id,activity_date) DO UPDATE SET
    matches_played=user_activity_daily.matches_played+1,
    matches_won=user_activity_daily.matches_won+EXCLUDED.matches_won;
  UPDATE analytics_pipeline_state SET last_match_at=GREATEST(COALESCE(last_match_at,NEW.completed_at),NEW.completed_at)
    WHERE singleton=true;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS match_activity_analytics ON match_history;
CREATE TRIGGER match_activity_analytics AFTER INSERT ON match_history
FOR EACH ROW EXECUTE FUNCTION record_match_activity();

-- Historical match events are the only source that can be reconstructed here.
-- Their dates remain outside complete session/retention coverage.
WITH accepted AS (
  INSERT INTO analytics_match_activity_receipts(history_id)
  SELECT id FROM match_history ON CONFLICT DO NOTHING RETURNING history_id
), per_user AS (
  SELECT u.id AS user_id,(m.completed_at AT TIME ZONE 'UTC')::date AS activity_date,
    count(*)::integer AS played,count(*) FILTER (WHERE m.winner_id=u.id)::integer AS won
  FROM accepted a JOIN match_history m ON m.id=a.history_id
  JOIN LATERAL (SELECT id FROM users WHERE id IN (m.player1_id,m.player2_id)) u ON true
  GROUP BY u.id,(m.completed_at AT TIME ZONE 'UTC')::date
)
INSERT INTO user_activity_daily(user_id,activity_date,session_count,matches_played,matches_won)
SELECT user_id,activity_date,0,played,won FROM per_user
ON CONFLICT(user_id,activity_date) DO UPDATE SET
  matches_played=user_activity_daily.matches_played+EXCLUDED.matches_played,
  matches_won=user_activity_daily.matches_won+EXCLUDED.matches_won;

CREATE OR REPLACE FUNCTION refresh_retention_cohorts() RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_start date;
BEGIN
  SELECT coverage_start_date INTO v_start FROM analytics_pipeline_state WHERE singleton=true FOR UPDATE;
  IF (SELECT last_retention_at > now()-interval '15 minutes' FROM analytics_pipeline_state WHERE singleton=true) THEN RETURN; END IF;
  INSERT INTO retention_cohorts(cohort_date,cohort_size,day_1_retained,day_3_retained,day_7_retained,
    day_14_retained,day_30_retained,day_60_retained,day_90_retained)
  SELECT (u.create_time AT TIME ZONE 'UTC')::date, count(*)::integer,
    count(a1.user_id)::integer,count(a3.user_id)::integer,count(a7.user_id)::integer,
    count(a14.user_id)::integer,count(a30.user_id)::integer,count(a60.user_id)::integer,count(a90.user_id)::integer
  FROM users u
  LEFT JOIN user_activity_daily a1 ON a1.user_id=u.id AND a1.activity_date=(u.create_time AT TIME ZONE 'UTC')::date+1
  LEFT JOIN user_activity_daily a3 ON a3.user_id=u.id AND a3.activity_date=(u.create_time AT TIME ZONE 'UTC')::date+3
  LEFT JOIN user_activity_daily a7 ON a7.user_id=u.id AND a7.activity_date=(u.create_time AT TIME ZONE 'UTC')::date+7
  LEFT JOIN user_activity_daily a14 ON a14.user_id=u.id AND a14.activity_date=(u.create_time AT TIME ZONE 'UTC')::date+14
  LEFT JOIN user_activity_daily a30 ON a30.user_id=u.id AND a30.activity_date=(u.create_time AT TIME ZONE 'UTC')::date+30
  LEFT JOIN user_activity_daily a60 ON a60.user_id=u.id AND a60.activity_date=(u.create_time AT TIME ZONE 'UTC')::date+60
  LEFT JOIN user_activity_daily a90 ON a90.user_id=u.id AND a90.activity_date=(u.create_time AT TIME ZONE 'UTC')::date+90
  WHERE u.create_time >= (v_start::timestamp AT TIME ZONE 'UTC')
    AND u.create_time < (((now() AT TIME ZONE 'UTC')::date+1)::timestamp AT TIME ZONE 'UTC')
    AND u.create_time >= (((now() AT TIME ZONE 'UTC')::date-90)::timestamp AT TIME ZONE 'UTC')
  GROUP BY (u.create_time AT TIME ZONE 'UTC')::date
  ON CONFLICT(cohort_date) DO UPDATE SET
    cohort_size=EXCLUDED.cohort_size,day_1_retained=EXCLUDED.day_1_retained,
    day_3_retained=EXCLUDED.day_3_retained,day_7_retained=EXCLUDED.day_7_retained,
    day_14_retained=EXCLUDED.day_14_retained,day_30_retained=EXCLUDED.day_30_retained,
    day_60_retained=EXCLUDED.day_60_retained,day_90_retained=EXCLUDED.day_90_retained;
  UPDATE analytics_pipeline_state SET last_retention_at=now(),last_error=NULL WHERE singleton=true;
END;
$$;
