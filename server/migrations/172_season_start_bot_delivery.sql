-- Season activation already owns the eligible audience and durable inbox.
-- Hand new start receipts to the existing bounded Telegram dispatcher atomically.
ALTER TABLE notification_campaigns DROP CONSTRAINT notification_campaigns_campaign_type_check;
ALTER TABLE notification_campaigns ADD CONSTRAINT notification_campaigns_campaign_type_check
 CHECK (campaign_type IN ('category_new','online_threshold','tournament_new','season_start'));

ALTER TABLE season_delivery_outbox ADD COLUMN push_campaign_id uuid REFERENCES notification_campaigns(id);
CREATE INDEX season_outbox_push_receipt ON season_delivery_outbox(push_campaign_id,user_id)
 WHERE push_campaign_id IS NOT NULL;

CREATE FUNCTION season_queue_start_push() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE campaign uuid;
BEGIN
 INSERT INTO notification_campaigns(id,campaign_type,dedupe_key,title,body,payload_json,action_url,enumeration_done)
 VALUES(gen_random_uuid(),'season_start','season:'||NEW.season_id||':'||NEW.event_key,
  'The season has started','View the season rules and join the ranked competition.',
  NEW.document||jsonb_build_object('seasonName',season_rules(NEW.season_id)->'name'),
  '/season/'||NEW.season_id,true)
 ON CONFLICT(campaign_type,dedupe_key) DO UPDATE SET status='pending',completed_at=NULL,updated_at=now()
 RETURNING id INTO campaign;
 -- The inbox is already committed in this transaction. Never insert it twice,
 -- and never enumerate accounts outside the activation's eligible snapshot.
 INSERT INTO notification_campaign_deliveries(campaign_id,user_id,inbox_status)
 VALUES(campaign,NEW.user_id,'sent') ON CONFLICT DO NOTHING;
 UPDATE season_delivery_outbox SET push_campaign_id=campaign,push_status='pending' WHERE id=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER season_start_push_after_inbox AFTER UPDATE OF delivered_at ON season_delivery_outbox
 FOR EACH ROW WHEN (OLD.delivered_at IS NULL AND NEW.delivered_at IS NOT NULL AND NEW.document->>'type'='season_start')
 EXECUTE FUNCTION season_queue_start_push();

CREATE FUNCTION season_record_start_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE season_delivery_outbox SET push_status=NEW.telegram_status
 WHERE push_campaign_id=NEW.campaign_id AND user_id=NEW.user_id;
 RETURN NEW;
END $$;
CREATE TRIGGER season_start_push_receipt AFTER UPDATE OF telegram_status ON notification_campaign_deliveries
 FOR EACH ROW WHEN (OLD.telegram_status IS DISTINCT FROM NEW.telegram_status)
 EXECUTE FUNCTION season_record_start_push();

-- Previously delivered inbox rows are intentionally not broadcast by a migration.
