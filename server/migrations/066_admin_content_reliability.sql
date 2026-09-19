-- Content administration is transactional across pooled Nakama SQL connections.
-- Existing invalid rank ranges are deliberately not rewritten by this migration.
ALTER TABLE rank_tiers ADD CONSTRAINT rank_tiers_valid_range CHECK (min_mmr >= 0 AND max_mmr >= min_mmr);
ALTER TABLE rank_tiers ADD CONSTRAINT rank_tiers_active_ranges_disjoint
  EXCLUDE USING gist (int8range(min_mmr::bigint, max_mmr::bigint + 1, '[)') WITH &&)
  WHERE (is_active);

CREATE OR REPLACE FUNCTION check_category_parent_cycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Serialize ancestry changes, including inserts, across application nodes.
  PERFORM pg_advisory_xact_lock(66001);
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.parent_id = NEW.id OR EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_id FROM categories WHERE id = NEW.parent_id
      UNION
      SELECT c.id, c.parent_id FROM categories c JOIN ancestors a ON c.id = a.parent_id
    ) SELECT 1 FROM ancestors WHERE id = NEW.id
  ) THEN RAISE EXCEPTION 'Category parent would create a cycle'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER categories_parent_cycle BEFORE INSERT OR UPDATE OF parent_id ON categories
  FOR EACH ROW EXECUTE FUNCTION check_category_parent_cycle();

-- The import fingerprint remains attached after manual edits or soft deletion:
-- replaying an old import must neither duplicate nor overwrite editorial work.
ALTER TABLE questions ADD COLUMN import_fingerprint text;
CREATE UNIQUE INDEX questions_import_fingerprint_unique ON questions(import_fingerprint);
ALTER TABLE questions ADD COLUMN seed_source_key text;
CREATE UNIQUE INDEX questions_seed_source_key_unique ON questions(seed_source_key);

CREATE TABLE question_bank_revisions (category text PRIMARY KEY, revision bigint NOT NULL DEFAULT 1);
INSERT INTO question_bank_revisions(category) SELECT DISTINCT category FROM questions;
CREATE OR REPLACE FUNCTION bump_question_bank_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    INSERT INTO question_bank_revisions(category, revision) VALUES (OLD.category, 1)
      ON CONFLICT (category) DO UPDATE SET revision = question_bank_revisions.revision + 1;
  END IF;
  IF TG_OP <> 'DELETE' AND (TG_OP = 'INSERT' OR NEW.category IS DISTINCT FROM OLD.category) THEN
    INSERT INTO question_bank_revisions(category, revision) VALUES (NEW.category, 1)
      ON CONFLICT (category) DO UPDATE SET revision = question_bank_revisions.revision + 1;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER questions_bank_revision AFTER INSERT OR UPDATE OR DELETE ON questions
  FOR EACH ROW EXECUTE FUNCTION bump_question_bank_revision();

CREATE TABLE home_publish_receipts (
  actor_id uuid NOT NULL,
  operation_id text NOT NULL,
  payload jsonb NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_id, operation_id)
);

CREATE OR REPLACE FUNCTION replace_home_featured_items(p_actor uuid, p_items jsonb, p_type text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE item jsonb;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) > 500 THEN
    RAISE EXCEPTION 'Featured items must be an array of at most 500 items';
  END IF;
  IF p_type IS NOT NULL AND p_type NOT IN ('category','tournament') THEN RAISE EXCEPTION 'Invalid featured type'; END IF;
  LOCK TABLE featured_items IN SHARE ROW EXCLUSIVE MODE;
  -- Reject the entire replacement; never silently drop malformed entries.
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    IF item->>'itemType' IS NULL OR item->>'itemType' NOT IN ('category','tournament')
      OR item->>'itemId' IS NULL OR (p_type IS NOT NULL AND item->>'itemType' <> p_type) THEN
      RAISE EXCEPTION 'Invalid featured item';
    END IF;
    IF (item->>'itemType' = 'category' AND NOT EXISTS (SELECT 1 FROM categories WHERE id = (item->>'itemId')::uuid))
      OR (item->>'itemType' = 'tournament' AND NOT EXISTS (SELECT 1 FROM tournaments WHERE id = (item->>'itemId')::uuid)) THEN
      RAISE EXCEPTION 'Featured item no longer exists';
    END IF;
    IF item ? 'displayOrder' AND ((item->>'displayOrder')::integer < 0) THEN RAISE EXCEPTION 'Invalid featured order'; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) x GROUP BY x->>'itemType', x->>'itemId' HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate featured item';
  END IF;
  -- Keep scheduling, IDs and activation metadata for retained entries.
  DELETE FROM featured_items f WHERE (p_type IS NULL OR f.item_type = p_type)
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) x
      WHERE x->>'itemType'=f.item_type AND (x->>'itemId')::uuid=f.item_id);
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    UPDATE featured_items SET display_order=COALESCE((item->>'displayOrder')::integer,display_order),
      is_active=CASE WHEN item ? 'isActive' THEN (item->>'isActive')::boolean ELSE is_active END
      WHERE item_type=item->>'itemType' AND item_id=(item->>'itemId')::uuid;
    IF NOT FOUND THEN
      INSERT INTO featured_items(item_type,item_id,display_order,is_active,created_by)
        VALUES(item->>'itemType',(item->>'itemId')::uuid,COALESCE((item->>'displayOrder')::integer,0),
          COALESCE((item->>'isActive')::boolean,true),p_actor);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION publish_home_draft(p_actor uuid, p_operation text, p_payload jsonb)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE previous jsonb; item jsonb; banner_id uuid; keep_ids uuid[] := '{}';
BEGIN
  IF p_operation IS NULL OR length(p_operation) < 1 OR length(p_operation) > 200 THEN RAISE EXCEPTION 'Invalid publish operation ID'; END IF;
  -- Also serializes legacy banner/section/featured writers through their table locks.
  LOCK TABLE home_banners, home_sections, featured_items IN SHARE ROW EXCLUSIVE MODE;
  SELECT payload INTO previous FROM home_publish_receipts WHERE actor_id=p_actor AND operation_id=p_operation;
  IF FOUND THEN
    IF previous <> p_payload THEN RAISE EXCEPTION 'Publish operation ID was reused for a different draft'; END IF;
    RETURN true;
  END IF;
  IF jsonb_typeof(p_payload->'banners') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_payload->'sections') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_payload->'featuredItems') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Full Home draft required'; END IF;
  IF jsonb_array_length(p_payload->'banners') > 500 THEN RAISE EXCEPTION 'Too many banners'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload->'sections') x GROUP BY x->>'sectionKey' HAVING count(*) > 1)
    OR jsonb_array_length(p_payload->'sections') <> (SELECT count(*) FROM home_sections) THEN
    RAISE EXCEPTION 'Home sections changed. Reload the draft';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'banners') LOOP
    IF NULLIF(btrim(item->>'title'),'') IS NULL OR length(item->>'title') > 255 THEN RAISE EXCEPTION 'Banner title required (maximum 255 characters)'; END IF;
    IF item->>'actionType' IS NULL OR item->>'actionType' NOT IN ('url','category','tournament','screen') THEN RAISE EXCEPTION 'Invalid banner action'; END IF;
    IF (item->>'startDate')::timestamptz > (item->>'endDate')::timestamptz THEN RAISE EXCEPTION 'Banner end date precedes start date'; END IF;
    banner_id := NULLIF(item->>'id','')::uuid;
    IF banner_id IS NOT NULL THEN
      IF banner_id = ANY(keep_ids) OR NOT EXISTS(SELECT 1 FROM home_banners WHERE id=banner_id) THEN
        RAISE EXCEPTION 'Banner changed or appears twice. Reload the draft';
      END IF;
      UPDATE home_banners SET title=btrim(item->>'title'),body=COALESCE(item->>'body',''),image_url=COALESCE(item->>'imageUrl',''),
        action_url=COALESCE(item->>'actionUrl',''),action_type=item->>'actionType',action_data=CASE WHEN item ? 'actionData' THEN item->'actionData' ELSE action_data END,
        start_date=(item->>'startDate')::timestamptz,end_date=(item->>'endDate')::timestamptz,
        display_order=COALESCE((item->>'displayOrder')::integer,0),is_active=COALESCE((item->>'isActive')::boolean,true),updated_at=now()
        WHERE id=banner_id;
    ELSE
      INSERT INTO home_banners(title,body,image_url,action_url,action_type,action_data,start_date,end_date,display_order,is_active,created_by)
      VALUES(btrim(item->>'title'),COALESCE(item->>'body',''),COALESCE(item->>'imageUrl',''),COALESCE(item->>'actionUrl',''),item->>'actionType',item->'actionData',
        (item->>'startDate')::timestamptz,(item->>'endDate')::timestamptz,COALESCE((item->>'displayOrder')::integer,0),COALESCE((item->>'isActive')::boolean,true),p_actor)
      RETURNING id INTO banner_id;
    END IF;
    keep_ids := array_append(keep_ids,banner_id);
  END LOOP;
  DELETE FROM home_banners WHERE NOT (id = ANY(keep_ids));
  PERFORM replace_home_featured_items(p_actor,p_payload->'featuredItems');
  FOR item IN SELECT value FROM jsonb_array_elements(p_payload->'sections') LOOP
    IF NOT EXISTS(SELECT 1 FROM home_sections WHERE section_key=item->>'sectionKey') THEN RAISE EXCEPTION 'Unknown Home section'; END IF;
    IF jsonb_typeof(item->'isVisible') IS DISTINCT FROM 'boolean' OR NOT (item ? 'displayOrder') THEN RAISE EXCEPTION 'Invalid Home section'; END IF;
    UPDATE home_sections SET is_visible=(item->>'isVisible')::boolean,display_order=(item->>'displayOrder')::integer,updated_at=now()
      WHERE section_key=item->>'sectionKey';
  END LOOP;
  INSERT INTO home_publish_receipts(actor_id,operation_id,payload) VALUES(p_actor,p_operation,p_payload);
  INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,new_value)
    VALUES(p_actor,'home_draft_publish','home','all',jsonb_build_object('operationId',p_operation));
  RETURN true;
END $$;
