-- Inbox rows are exactly once; transient websocket invalidation is at least once.
-- A bounded lease lets another runtime recover a crashed delivery worker.
ALTER TABLE community_outbox ADD COLUMN signal_sent_at timestamptz;
ALTER TABLE community_outbox ADD COLUMN signal_lease_until timestamptz;
ALTER TABLE community_outbox ADD COLUMN signal_attempts integer NOT NULL DEFAULT 0;
CREATE INDEX community_signal_pending ON community_outbox(signal_lease_until,created_at)
 WHERE delivered_at IS NOT NULL AND signal_sent_at IS NULL AND NOT skipped;
CREATE FUNCTION community_claim_signals(p_limit integer DEFAULT 30) RETURNS jsonb LANGUAGE sql AS $$
 WITH candidates AS MATERIALIZED (
  SELECT id FROM community_outbox WHERE delivered_at IS NOT NULL AND signal_sent_at IS NULL AND NOT skipped
   AND(signal_lease_until IS NULL OR signal_lease_until<now()) AND created_at>now()-interval '7 days'
   AND community_notification_visible(recipient_id,jsonb_build_object('communityEventId',id))
  ORDER BY created_at,id LIMIT least(50,greatest(1,p_limit)) FOR UPDATE SKIP LOCKED
 ),claimed AS (
  UPDATE community_outbox o SET signal_lease_until=clock_timestamp()+interval '30 seconds',signal_attempts=signal_attempts+1
   FROM candidates c WHERE o.id=c.id RETURNING o.id,o.recipient_id
 ) SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'userId',recipient_id)),'[]') FROM claimed
$$;
