-- Supports stable cursor pagination for full inbox history (not just unread rows).
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_notifications_user_history_cursor
  ON notifications (user_id, created_at DESC, id DESC);
