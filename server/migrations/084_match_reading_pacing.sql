BEGIN;

-- Preserve selected presets and all other timing overrides. The runtime also
-- normalizes older profiles, so deployment order cannot extend the read phase.
UPDATE game_config
SET config_value = jsonb_set(config_value, '{questionReadMs}', '2000'::jsonb)
WHERE config_key = 'flow_pacing_profiles'
  AND jsonb_typeof(config_value) = 'object';

COMMIT;
