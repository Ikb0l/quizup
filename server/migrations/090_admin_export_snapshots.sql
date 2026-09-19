-- A paged export reads one immutable snapshot, even while another admin edits.
CREATE TABLE admin_question_exports (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  contents jsonb NOT NULL,
  categories jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '1 day'
);
CREATE INDEX admin_question_exports_expiry ON admin_question_exports(expires_at);
CREATE FUNCTION create_question_export(p_id uuid,p_actor uuid,p_filters jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE content jsonb; topics jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(66001);
  IF p_filters->>'scope'='selected' AND coalesce(jsonb_array_length(p_filters->'ids'),0) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Select 1–100 questions to export'; END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]') INTO content FROM (
    SELECT * FROM questions q WHERE (p_filters->>'scope'='backup' OR (
      (coalesce(p_filters->>'category','')='' OR q.category=p_filters->>'category')
      AND (coalesce(p_filters->>'difficulty','')='' OR q.difficulty=p_filters->>'difficulty')
      AND (coalesce(p_filters->>'questionType','')='' OR q.question_type=p_filters->>'questionType')
      AND (coalesce(p_filters->>'search','')='' OR q.question_text ILIKE '%'||(p_filters->>'search')||'%')
      AND (coalesce((p_filters->>'showInactive')::boolean,false) OR q.is_active=coalesce((p_filters->>'isActive')::boolean,true))
    )) AND (p_filters->'ids' IS NULL OR p_filters->'ids'='null' OR q.id::text IN (SELECT jsonb_array_elements_text(p_filters->'ids')))
    ORDER BY q.id LIMIT 5001
  ) q;
  IF jsonb_array_length(content)>5000 OR octet_length(content::text)>20*1024*1024 THEN RAISE EXCEPTION 'Export smaller topic collections: each package supports 5,000 questions and 20 MB'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'categoryKey',category_key,'name',name,'description',description,
    'icon',icon,'iconUrl',icon_url,'parentId',parent_id,'categoryType',category_type,'isActive',is_active,'revision',revision,
    'questionsPerMatch',questions_per_match,'questionsPerMatchOverride',questions_per_match,'useGlobalQuestionCount',questions_per_match IS NULL,
    'minQuestionsRequired',min_questions_required,'timePerQuestion',time_per_question,'displayOrder',display_order) ORDER BY id),'[]') INTO topics FROM categories;
  DELETE FROM admin_question_exports WHERE id IN (SELECT id FROM admin_question_exports WHERE expires_at<now() ORDER BY expires_at LIMIT 20);
  INSERT INTO admin_question_exports(id,owner_id,contents,categories) VALUES(p_id,p_actor,content,topics);
  RETURN p_id;
END; $$;
