-- Runtime integration is additive and deliberately does not alter question content.
ALTER TABLE tournaments ADD COLUMN IF NOT EXISTS progression_eligible boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS progression_tournament_report_lookup ON progression_sources
  ((facts->>'tournamentMatchId')) WHERE source_kind='match_completed' AND facts->'tournamentReport' IS NOT NULL;

CREATE OR REPLACE FUNCTION guard_tournament_progression_eligibility()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.progression_eligible IS DISTINCT FROM OLD.progression_eligible
    AND (OLD.status <> 'upcoming' OR OLD.registration_start <= NOW()
      OR EXISTS(SELECT 1 FROM tournament_participants WHERE tournament_id=OLD.id)) THEN
    RAISE EXCEPTION 'Tournament progression eligibility is fixed before registration';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS tournament_progression_eligibility_guard ON tournaments;
CREATE TRIGGER tournament_progression_eligibility_guard BEFORE UPDATE ON tournaments
FOR EACH ROW EXECUTE FUNCTION guard_tournament_progression_eligibility();

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK(type=ANY(ARRAY[
  'tournament_reminder','tournament_start','tournament_starting','tournament_result',
  'tournament_match_ready','match_result','tournament_reminder_1h','tournament_reminder_15m',
  'tournament_ready_check','tournament_match_forfeit_win','tournament_match_forfeit_loss',
  'tournament_eliminated','tournament_victory','tournament_complete','tournament_bracket_update',
  'friend_challenge','friend_request','friend_accepted','challenge_accepted','challenge_declined','challenge_expired',
  'daily_reward','streak_reminder','season_start','season_end','season_reward','badge_earned',
  'rank_up','rank_down','donation_thanks','achievement','category_new','online_threshold',
  'tournament_new','system','admin_message','progression_reward'
]::varchar[]));
CREATE UNIQUE INDEX IF NOT EXISTS notifications_progression_event_unique
  ON notifications(user_id,(data->>'sourceId')) WHERE type='progression_reward';

-- This function commits the persistent inbox entry before any best-effort socket
-- delivery. Retrying after a lost acknowledgement cannot create another entry.
CREATE OR REPLACE FUNCTION prepare_progression_notification(target_outbox uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE delivery progression_delivery_outbox%ROWTYPE;
DECLARE source progression_sources%ROWTYPE;
DECLARE preference jsonb;
BEGIN
  SELECT * INTO delivery FROM progression_delivery_outbox WHERE id=target_outbox FOR UPDATE;
  IF NOT FOUND OR delivery.delivered_at IS NOT NULL THEN RETURN NULL; END IF;
  SELECT * INTO source FROM progression_sources WHERE id=delivery.source_id;
  SELECT preferences INTO preference FROM progression_accounts
    WHERE user_id=delivery.user_id AND epoch_id=delivery.epoch_id;
  IF (source.source_kind='admin_correction' OR jsonb_array_length(COALESCE(source.receipt->'unlocks','[]'::jsonb))>0)
    AND COALESCE((preference->>'achievementNotifications')::boolean,true) THEN
    INSERT INTO notifications(user_id,type,title,body,data,action_url)
    VALUES(delivery.user_id,'progression_reward','Progression reward','You have earned a new reward.',
      jsonb_build_object('sourceId',source.id,'type','progression_reward',
        'titleKey',CASE WHEN source.source_kind='admin_correction' THEN 'progression.correctionNotificationTitle' ELSE 'progression.notificationTitle' END,
        'bodyKey',CASE WHEN source.source_kind='admin_correction' THEN 'progression.correctionNotificationBody' ELSE 'progression.notificationBody' END,
        'unlockCount',jsonb_array_length(source.receipt->'unlocks')),
      '#/progression/receipts/'||source.id::text)
    ON CONFLICT(user_id,(data->>'sourceId')) WHERE type='progression_reward' DO NOTHING;
  END IF;
  UPDATE progression_delivery_outbox SET attempts=attempts+1,next_attempt_at=NOW()+INTERVAL '30 seconds'
    WHERE id=delivery.id;
  RETURN jsonb_build_object('id',delivery.id,'userId',delivery.user_id,'sourceId',delivery.source_id,
    'revision',delivery.revision,'type','progression_changed');
END;
$$;
