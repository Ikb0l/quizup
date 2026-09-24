-- A full admin settings form commits under one revision and one transaction.
CREATE TABLE IF NOT EXISTS game_settings_revision (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  revision bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO game_settings_revision(singleton,revision) VALUES(true,0) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION apply_game_settings_revision(p_expected bigint, p_changes jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE current_revision bigint; config_name text; config_value jsonb;
BEGIN
  IF p_expected IS NULL OR p_expected < 0 OR jsonb_typeof(p_changes) <> 'object' THEN
    RAISE EXCEPTION 'Invalid game settings revision request';
  END IF;
  SELECT revision INTO current_revision FROM game_settings_revision WHERE singleton=true FOR UPDATE;
  IF current_revision IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'GAME_SETTINGS_CONFLICT: current revision %', current_revision;
  END IF;
  FOR config_name,config_value IN SELECT key,value FROM jsonb_each(p_changes) LOOP
    IF config_name <> ALL(ARRAY[
      'question_counts','time_per_question_ms','flow_pacing_profiles',
      'bot_tournament_default_policy','bot_tournament_difficulty_profile',
      'community_alerts_enabled','community_online_threshold',
      'community_online_cooldown_minutes','community_dispatch_batch_size',
      'telegram_dispatch_per_run','telegram_miniapp_deeplink_base'
    ]) THEN
      RAISE EXCEPTION 'Unsupported game setting: %', config_name;
    END IF;
    INSERT INTO game_config(config_key,config_value,updated_at)
    VALUES(config_name,config_value,now())
    ON CONFLICT(config_key) DO UPDATE SET config_value=excluded.config_value,updated_at=excluded.updated_at;
  END LOOP;
  IF p_changes <> '{}'::jsonb THEN
    UPDATE game_settings_revision SET revision=revision+1,updated_at=now() WHERE singleton=true
    RETURNING revision INTO current_revision;
  END IF;
  RETURN current_revision;
END;
$$;
