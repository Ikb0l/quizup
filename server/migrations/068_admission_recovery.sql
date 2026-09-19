-- Preserve the opaque node-qualified runtime identity; legacy UUIDs remain historical references.
ALTER TABLE pending_challenges ADD COLUMN IF NOT EXISTS runtime_match_id text;

ALTER TABLE donations ADD COLUMN IF NOT EXISTS stars_scan_offset integer NOT NULL DEFAULT 0 CHECK (stars_scan_offset>=0);
