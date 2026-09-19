-- Immutable, deduplicated assets survive edits/deletion for completed-match reviews.
CREATE TABLE question_images (
  id uuid PRIMARY KEY,
  content_hash text NOT NULL UNIQUE CHECK (length(content_hash) = 64),
  jpeg bytea NOT NULL CHECK (octet_length(jpeg) BETWEEN 128 AND 98304),
  width integer NOT NULL CHECK (width BETWEEN 32 AND 1280),
  height integer NOT NULL CHECK (height BETWEEN 32 AND 1280),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE questions ADD COLUMN image jsonb;
ALTER TABLE questions ADD COLUMN image_id uuid GENERATED ALWAYS AS ((image->>'id')::uuid) STORED
  REFERENCES question_images(id) ON DELETE RESTRICT;
ALTER TABLE questions ADD CONSTRAINT question_image_shape CHECK (image IS NULL OR (
  jsonb_typeof(image) = 'object' AND image ?& ARRAY['id','alt','width','height'] AND
  jsonb_typeof(image->'alt') = 'string' AND length(btrim(image->>'alt')) BETWEEN 1 AND 300 AND
  (image->>'width')::integer BETWEEN 32 AND 1280 AND (image->>'height')::integer BETWEEN 32 AND 1280
));
CREATE INDEX questions_image_id_idx ON questions(image_id) WHERE image_id IS NOT NULL;
