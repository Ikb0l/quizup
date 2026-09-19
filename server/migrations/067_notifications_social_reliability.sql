-- A block remains canonical even when Nakama relationship projection cleanup fails.
CREATE TABLE blocked_relationship_cleanup (
  user_id uuid NOT NULL, blocked_user_id uuid NOT NULL,
  attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(), last_error text,
  PRIMARY KEY(user_id,blocked_user_id)
);
CREATE OR REPLACE FUNCTION record_user_block(p_user uuid,p_target uuid,p_reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO blocked_users(user_id,blocked_user_id,reason) VALUES(p_user,p_target,p_reason)
    ON CONFLICT(user_id,blocked_user_id) DO NOTHING;
  INSERT INTO blocked_relationship_cleanup(user_id,blocked_user_id) VALUES(p_user,p_target)
    ON CONFLICT(user_id,blocked_user_id) DO UPDATE SET next_attempt_at=now();
END $$;

-- Daily limits count committed, unique reports, including concurrent requests.
CREATE OR REPLACE FUNCTION submit_report_receipt(p_reporter uuid,p_request uuid,p_kind text,p_target_key text,
  p_target uuid,p_reason text,p_labels jsonb,p_note text,p_context jsonb)
RETURNS TABLE(report_id uuid,duplicate boolean,report jsonb) LANGUAGE plpgsql AS $$
DECLARE existing moderation_reports%ROWTYPE; admitted integer; inserted uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('report:'||p_reporter::text,0));
  SELECT * INTO existing FROM moderation_reports WHERE reporter_id=p_reporter AND
    (request_id=p_request OR(kind=p_kind AND target_key=p_target_key AND status IN('pending','reviewing')))
    ORDER BY(request_id=p_request) DESC LIMIT 1;
  IF FOUND THEN
    IF existing.kind<>p_kind OR existing.target_key<>p_target_key THEN RAISE EXCEPTION 'Request ID already used'; END IF;
    IF p_kind='question' AND existing.context->'question'->>'questionId' IS DISTINCT FROM p_context->'question'->>'questionId' THEN
      RAISE EXCEPTION 'Report context unavailable';
    END IF;
    RETURN QUERY SELECT existing.id,true,to_jsonb(existing)||jsonb_build_object('created_at',to_char(existing.created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US'),'updated_at',to_char(existing.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US')); RETURN;
  END IF;
  INSERT INTO moderation_report_limits(user_id,day,attempts) VALUES(p_reporter,(now() AT TIME ZONE 'UTC')::date,1)
    ON CONFLICT(user_id,day) DO UPDATE SET attempts=moderation_report_limits.attempts+1
      WHERE moderation_report_limits.attempts<10 RETURNING attempts INTO admitted;
  IF admitted IS NULL THEN RAISE EXCEPTION 'Report limit reached'; END IF;
  INSERT INTO moderation_reports(reporter_id,request_id,kind,target_key,target_user_id,reason_code,reason_labels,note,context)
    VALUES(p_reporter,p_request,p_kind,p_target_key,p_target,p_reason,p_labels,p_note,p_context) RETURNING id INTO inserted;
  SELECT * INTO existing FROM moderation_reports WHERE id=inserted;
  RETURN QUERY SELECT existing.id,false,to_jsonb(existing)||jsonb_build_object('created_at',to_char(existing.created_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US'),'updated_at',to_char(existing.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS.US'));
END $$;

ALTER TABLE notification_campaigns ADD COLUMN enumeration_done boolean NOT NULL DEFAULT false;
CREATE TABLE notification_campaign_deliveries (
  campaign_id uuid NOT NULL REFERENCES notification_campaigns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  inbox_status text NOT NULL DEFAULT 'pending' CHECK(inbox_status IN('pending','sent','skipped','failed')),
  telegram_status text NOT NULL DEFAULT 'pending' CHECK(telegram_status IN('pending','uncertain','sent','skipped','failed')),
  telegram_claim text,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(campaign_id,user_id)
);
CREATE INDEX notification_campaign_deliveries_retry ON notification_campaign_deliveries(campaign_id,next_attempt_at)
  WHERE inbox_status IN('pending','failed') OR telegram_status IN('pending','failed');
-- Existing inbox receipts suppress replay; old external delivery has no reliable receipt.
INSERT INTO notification_campaign_deliveries(campaign_id,user_id,inbox_status,telegram_status)
  SELECT DISTINCT c.id,n.user_id,'sent','uncertain' FROM notifications n
  JOIN notification_campaigns c ON c.id::text=n.data->>'campaignId' ON CONFLICT DO NOTHING;
UPDATE notification_campaigns SET cursor_user_id=NULL WHERE status IN('pending','in_progress');
