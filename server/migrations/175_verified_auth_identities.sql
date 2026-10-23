-- Authorization provenance must never be created through Nakama's client
-- storage API. Existing sessions establish this proof on verified sign-in.
CREATE TABLE IF NOT EXISTS verified_auth_identities (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('telegram', 'admin_token', 'web', 'bridge')),
  custom_id TEXT NOT NULL,
  telegram_id BIGINT NOT NULL DEFAULT 0,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((provider IN ('telegram', 'admin_token') AND telegram_id > 0
          AND custom_id = 'telegram_' || telegram_id::text)
      OR (provider IN ('web', 'bridge') AND telegram_id = 0))
);
