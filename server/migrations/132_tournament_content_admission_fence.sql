-- Reserve public exposure at game admission, before any question can be shown.
-- This prevents a long-running public game or saved challenge from becoming an
-- apparently fresh tournament bank before its completion analytics arrive.
CREATE FUNCTION reserve_public_questions(p_ids uuid[]) RETURNS TABLE(id uuid) LANGUAGE plpgsql AS $$
BEGIN
 IF cardinality(p_ids) IS NULL OR cardinality(p_ids)=0 OR cardinality(p_ids)>1000 THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(66001);
 PERFORM q.id FROM questions q WHERE q.id=ANY(p_ids) ORDER BY q.id FOR SHARE;
 IF (SELECT count(DISTINCT q.id) FROM questions q WHERE q.id=ANY(p_ids) AND question_publicly_available(q.id))<>cardinality(p_ids) THEN RETURN; END IF;
 INSERT INTO public_question_exposures(selection_key)
  SELECT DISTINCT q.selection_key FROM questions q WHERE q.id=ANY(p_ids) ON CONFLICT DO NOTHING;
 RETURN QUERY SELECT q.id FROM questions q WHERE q.id=ANY(p_ids);
END $$;
CREATE FUNCTION lock_question_privacy_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(66001);
 RETURN NEW;
END $$;
CREATE TRIGGER b_question_privacy_lock BEFORE INSERT OR UPDATE OF category,question_text,options,correct_index,passage_text,question_type,image,option_order,is_active
 ON questions FOR EACH ROW EXECUTE FUNCTION lock_question_privacy_change();

-- Hidden topic parents must not disable an already published season's subjects.
CREATE OR REPLACE FUNCTION season_guard_topic_dependency() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE emergency_retire boolean:=false;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.category_key,NEW.rating_policy,NEW.parent_id,NEW.is_active,NEW.rating_policy_version,NEW.tournament_only)
   IS NOT DISTINCT FROM ROW(OLD.category_key,OLD.rating_policy,OLD.parent_id,OLD.is_active,OLD.rating_policy_version,OLD.tournament_only) THEN RETURN NEW;END IF;
  emergency_retire:=OLD.is_active AND NOT NEW.is_active AND
   ROW(NEW.category_key,NEW.rating_policy,NEW.parent_id,NEW.tournament_only) IS NOT DISTINCT FROM ROW(OLD.category_key,OLD.rating_policy,OLD.parent_id,OLD.tournament_only);
 END IF;
 PERFORM 1 FROM season_competition_slot WHERE id='main' FOR UPDATE;
 IF EXISTS(SELECT 1 FROM season_topic_references(OLD.id::text) ref JOIN seasons s ON s.id=ref.season_id
  WHERE NOT(emergency_retire AND s.admissions_paused AND length(COALESCE(s.pause_reason,''))>=5)) THEN
  RAISE EXCEPTION 'SEASON_PUBLISHED_TOPIC_DEPENDENCY';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
