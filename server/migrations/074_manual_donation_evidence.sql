-- Legacy confirmations remain identifiable by a NULL receipt; do not invent evidence.
ALTER TABLE donations ADD COLUMN IF NOT EXISTS manual_confirmation jsonb;
COMMENT ON COLUMN donations.manual_confirmation IS 'Immutable manual receipt: actor, reference, method and confirmation timestamp; null for legacy/provider confirmations.';
