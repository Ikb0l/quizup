CREATE TABLE IF NOT EXISTS moderation_report_reasons (
  kind text NOT NULL CHECK (kind IN ('question', 'player')),
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{0,39}$'),
  label_en text NOT NULL CHECK (length(label_en) BETWEEN 1 AND 100),
  label_uz text NOT NULL CHECK (length(label_uz) BETWEEN 1 AND 100),
  enabled boolean NOT NULL DEFAULT true,
  sort_order int NOT NULL DEFAULT 0,
  version int NOT NULL DEFAULT 1,
  PRIMARY KEY (kind, code)
);
INSERT INTO moderation_report_reasons(kind, code, label_en, label_uz, sort_order) VALUES
  ('question','wrong_answer','Wrong answer','Javob noto‘g‘ri',10),
  ('question','unclear','Unclear question','Savol tushunarsiz',20),
  ('question','typo','Spelling or translation','Imlo yoki tarjima',30),
  ('question','inappropriate','Inappropriate content','Nomaqbul mazmun',40),
  ('question','other','Something else','Boshqa sabab',50),
  ('player','harassment','Harassment','Haqorat yoki ta’qib',10),
  ('player','cheating','Suspected cheating','Qoidabuzarlik gumoni',20),
  ('player','inappropriate_profile','Inappropriate profile','Nomaqbul profil',30),
  ('player','spam','Spam','Spam',40),
  ('player','other','Something else','Boshqa sabab',50)
ON CONFLICT (kind, code) DO NOTHING;

CREATE TABLE IF NOT EXISTS moderation_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES users(id) ON DELETE SET NULL,
  request_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('question', 'player')),
  target_key text NOT NULL,
  target_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  reason_code text NOT NULL,
  reason_labels jsonb NOT NULL,
  note text NOT NULL CHECK (length(note) <= 1000),
  context jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','reviewing','resolved','dismissed')),
  outcome text NOT NULL DEFAULT '' CHECK (outcome IN ('','corrected','action_taken','no_violation','insufficient_evidence','duplicate')),
  internal_note text NOT NULL DEFAULT '' CHECK (length(internal_note) <= 2000),
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (reporter_id, request_id),
  FOREIGN KEY (kind, reason_code) REFERENCES moderation_report_reasons(kind, code),
  CHECK ((status IN ('pending','reviewing') AND outcome = '') OR
    (status = 'resolved' AND outcome IN ('corrected','action_taken')) OR
    (status = 'dismissed' AND outcome IN ('no_violation','insufficient_evidence','duplicate')))
);
CREATE UNIQUE INDEX IF NOT EXISTS moderation_reports_active_target
  ON moderation_reports(reporter_id, kind, target_key) WHERE status IN ('pending','reviewing');
CREATE INDEX IF NOT EXISTS moderation_reports_owner_cursor ON moderation_reports(reporter_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS moderation_reports_queue_cursor ON moderation_reports(status, created_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS moderation_report_limits (
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  attempts int NOT NULL,
  PRIMARY KEY (user_id, day)
);
