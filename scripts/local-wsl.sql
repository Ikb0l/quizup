-- Apply only to the WSL copy: background jobs must not contact real users/providers.
BEGIN;
UPDATE game_config SET config_value = '""'::jsonb WHERE config_key = 'telegram_bot_token';
UPDATE game_config SET config_value = 'false'::jsonb WHERE config_key = 'community_alerts_enabled';
UPDATE ai_generation_settings
SET settings = settings || '{"enabled":false,"killSwitch":true}'::jsonb;
UPDATE ai_provider_credentials SET is_active = false;
COMMIT;
