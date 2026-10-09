-- Published competition facts stay frozen while their season can admit or settle.
CREATE FUNCTION season_topic_references(p_id text) RETURNS TABLE(season_id uuid) LANGUAGE sql STABLE AS $$
 WITH RECURSIVE referenced AS (
  SELECT s.id AS season_id,c.id,c.parent_id,c.rating_policy,ARRAY[c.id] AS visited
  FROM seasons s JOIN season_rule_revisions r ON r.season_id=s.id AND r.revision=s.rules_revision
  CROSS JOIN LATERAL jsonb_array_elements(r.rules->'topics') t
  JOIN categories c ON c.id::text=t->>'id'
  WHERE s.schema_version=1 AND s.lifecycle IN('scheduled','active','settling')
  UNION ALL
  SELECT r.season_id,c.id,c.parent_id,c.rating_policy,r.visited||c.id
  FROM referenced r JOIN categories c ON c.id=r.parent_id
  WHERE r.rating_policy='inherit' AND NOT c.id=ANY(r.visited)
 ) SELECT DISTINCT r.season_id FROM referenced r WHERE r.id::text=p_id
$$;

CREATE FUNCTION season_dependency_impact(p_kind text,p_id text) RETURNS jsonb LANGUAGE sql STABLE AS $$
 WITH refs AS (
  SELECT s.*,r.rules FROM seasons s JOIN season_rule_revisions r
   ON r.season_id=s.id AND r.revision=s.rules_revision
  WHERE s.schema_version=1 AND r.published_at IS NOT NULL AND (
   p_kind='topic' AND s.id IN(SELECT season_id FROM season_topic_references(p_id))
   OR p_kind='rank' AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.rules->'ranks') x WHERE x->>'id'=p_id)
   OR p_kind='reward' AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.rules->'rewards') x WHERE x->>'id'=p_id)
  )
 ), limited AS (SELECT * FROM refs ORDER BY season_number DESC LIMIT 30)
 SELECT jsonb_build_object('kind',p_kind,'id',p_id,'blocked',p_kind='topic' AND EXISTS(SELECT 1 FROM refs),
  'total',(SELECT count(*) FROM refs),'references',COALESCE((SELECT jsonb_agg(jsonb_build_object(
   'seasonId',id,'seasonNumber',season_number,'name',rules->'name','state',lifecycle,
   'admissionsPaused',admissions_paused,'rulesRevision',rules_revision,
   'lockedFields',CASE WHEN p_kind='topic' THEN '["category_key","rating_policy","parent_id","is_active","delete"]'::jsonb ELSE '[]'::jsonb END
  ) ORDER BY season_number DESC) FROM limited),'[]'::jsonb),
  'message',CASE WHEN p_kind='topic' THEN 'Published seasons preserve topic eligibility. Names and question corrections remain editable; pause admissions before emergency retirement.'
   ELSE 'Published seasons retain their frozen definitions. Changes here apply to future configurations.' END)
$$;

CREATE FUNCTION season_guard_topic_dependency() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE emergency_retire boolean:=false;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.category_key,NEW.rating_policy,NEW.parent_id,NEW.is_active,NEW.rating_policy_version)
   IS NOT DISTINCT FROM ROW(OLD.category_key,OLD.rating_policy,OLD.parent_id,OLD.is_active,OLD.rating_policy_version) THEN RETURN NEW;END IF;
  emergency_retire:=OLD.is_active AND NOT NEW.is_active AND
   ROW(NEW.category_key,NEW.rating_policy,NEW.parent_id) IS NOT DISTINCT FROM ROW(OLD.category_key,OLD.rating_policy,OLD.parent_id);
 END IF;
 PERFORM 1 FROM season_competition_slot WHERE id='main' FOR UPDATE;
 IF EXISTS(SELECT 1 FROM season_topic_references(OLD.id::text) ref JOIN seasons s ON s.id=ref.season_id
  WHERE NOT(emergency_retire AND s.admissions_paused AND length(COALESCE(s.pause_reason,''))>=5)) THEN
  RAISE EXCEPTION 'SEASON_PUBLISHED_TOPIC_DEPENDENCY';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
CREATE TRIGGER season_guard_topic_dependency BEFORE UPDATE OR DELETE ON categories
 FOR EACH ROW EXECUTE FUNCTION season_guard_topic_dependency();
