-- Restore migration-owned control rows that a content-only export can omit.
-- Never overwrite configured switches, leases, cursors, revisions or budgets.
-- Defaults match migrations 120, 169, 097, 094, 145, 026 and 193 respectively.
INSERT INTO season_control(singleton) VALUES (true) ON CONFLICT DO NOTHING;
INSERT INTO season_competition_slot(id) VALUES ('main') ON CONFLICT DO NOTHING;
INSERT INTO fair_play_worker(id) VALUES (true) ON CONFLICT DO NOTHING;
INSERT INTO ranked_reset_control(singleton) VALUES (true) ON CONFLICT DO NOTHING;
INSERT INTO analytics_pipeline_state(singleton) VALUES (true) ON CONFLICT DO NOTHING;
INSERT INTO tournament_operations_heartbeat(id,last_seen_at) VALUES (true,now()) ON CONFLICT DO NOTHING;
INSERT INTO ai_generation_settings(settings_key) VALUES ('global') ON CONFLICT DO NOTHING;
INSERT INTO season_worker_stages(stage) VALUES
  ('settlement'),('championships'),('delivery'),('recurrence'),('reminders')
  ON CONFLICT DO NOTHING;
