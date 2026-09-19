-- Authoritative completion intent survives runtime loss. Projections retry from
-- these immutable inputs; their storage receipts prevent duplicate accounting.
CREATE TABLE IF NOT EXISTS accepted_match_results (
  match_id text PRIMARY KEY,
  input jsonb NOT NULL,
  result jsonb,
  completed boolean NOT NULL DEFAULT false,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  retry_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS accepted_match_results_pending
  ON accepted_match_results(retry_at) WHERE NOT completed;

-- A separate receipt preserves existing historical duplicates as evidence while
-- making all new analytics writes idempotent, without deleting old records.
CREATE TABLE IF NOT EXISTS match_history_receipts (
  match_id text PRIMARY KEY,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO match_history_receipts(match_id)
  SELECT DISTINCT match_id FROM match_history ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS question_analytics_receipts (
  match_id text PRIMARY KEY,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
