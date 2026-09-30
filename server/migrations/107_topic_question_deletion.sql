-- Topic-wide soft deletion uses the same history-preserving semantics as the
-- existing delete buttons. No question IDs or page-size limits cross the wire.
CREATE FUNCTION preview_topic_question_deletion(p_category text, p_descendants boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb;
BEGIN
  IF p_category IS NULL OR btrim(p_category)='' OR p_descendants IS NULL THEN
    RAISE EXCEPTION 'Select one topic';
  END IF;
  WITH RECURSIVE scope AS (
    SELECT id,category_key,name,parent_id FROM categories WHERE category_key=p_category
    UNION
    SELECT c.id,c.category_key,c.name,c.parent_id FROM categories c JOIN scope s ON c.parent_id=s.id WHERE p_descendants
  ), counts AS (
    SELECT s.*,coalesce(b.revision,0)::text AS bank_revision,
      (SELECT count(*) FROM questions q WHERE q.category=s.category_key AND q.is_active) AS active,
      (SELECT count(*) FROM questions q WHERE q.category=s.category_key AND NOT q.is_active) AS inactive
    FROM scope s LEFT JOIN question_bank_revisions b ON b.category=s.category_key
  ) SELECT jsonb_build_object('category',p_category,'includeSubtopics',p_descendants,
      'name',(SELECT name FROM scope WHERE category_key=p_category),
      'activeCount',coalesce(sum(active),0),'inactiveCount',coalesce(sum(inactive),0),
      'topics',jsonb_agg(jsonb_build_object('category',category_key,'name',name,'activeCount',active) ORDER BY category_key),
      'revision',md5(jsonb_agg(to_jsonb(counts) ORDER BY category_key)::text)) INTO result FROM counts;
  IF result->>'name' IS NULL THEN RAISE EXCEPTION 'Topic not found'; END IF;
  RETURN result;
END $$;

CREATE FUNCTION delete_topic_questions(p_actor uuid,p_category text,p_descendants boolean,p_revision text,p_confirmation text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE reviewed jsonb; changed integer;
BEGIN
  -- Match bank activation's writer lock. Freeze the category tree too so the
  -- reviewed scope cannot gain a subtopic while deletion is in progress.
  LOCK TABLE categories IN SHARE MODE;
  LOCK TABLE questions IN SHARE ROW EXCLUSIVE MODE;
  reviewed=preview_topic_question_deletion(p_category,p_descendants);
  IF p_revision IS NULL OR p_revision IS DISTINCT FROM reviewed->>'revision' THEN
    RAISE EXCEPTION 'EDIT_CONFLICT: This topic changed. Refresh the review before deleting.';
  END IF;
  IF p_confirmation IS DISTINCT FROM reviewed->>'name' THEN RAISE EXCEPTION 'Type the topic name to confirm'; END IF;
  UPDATE questions SET is_active=false,updated_by=p_actor,updated_at=now()
    WHERE is_active AND category IN (SELECT value->>'category' FROM jsonb_array_elements(reviewed->'topics'));
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN jsonb_build_object('deletedCount',changed,'topics',reviewed->'topics');
END $$;
