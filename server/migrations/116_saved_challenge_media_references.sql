-- Retention queries protect committed snapshots. This FK also closes the race
-- between committing a new snapshot and deleting a formerly unused asset.
ALTER TABLE saved_challenge_questions ADD COLUMN image_id uuid
  GENERATED ALWAYS AS ((snapshot->'image'->>'id')::uuid) STORED
  REFERENCES question_images(id) ON DELETE RESTRICT;
CREATE INDEX saved_challenge_question_image_id ON saved_challenge_questions(image_id) WHERE image_id IS NOT NULL;
