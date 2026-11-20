-- Use the same dependency graph in the topic editor and the write guard.
CREATE FUNCTION topic_bank_dependencies(p_topic uuid)
RETURNS TABLE(kind text,id uuid,label text,stage text) LANGUAGE sql STABLE AS $$
 WITH RECURSIVE tree AS (
   SELECT c.id,c.category_key FROM categories c WHERE c.id=p_topic
   UNION SELECT c.id,c.category_key FROM categories c JOIN tree ON c.parent_id=tree.id
 ), ancestors AS (
   SELECT c.category_key,c.parent_id FROM categories c WHERE c.id=p_topic
   UNION SELECT c.category_key,c.parent_id FROM categories c JOIN ancestors a ON c.id=a.parent_id
 )
 SELECT 'tournament',t.id,t.name::text,CASE WHEN o.outage_at IS NOT NULL THEN 'outage recovery'
   WHEN o.held_reason IS NOT NULL THEN 'organizer review' WHEN o.publication_state='provisional' THEN 'results review' ELSE replace(t.status,'_',' ') END
 FROM tournaments t LEFT JOIN tournament_operations o ON o.tournament_id=t.id
 WHERE t.status IN ('upcoming','registration','in_progress','paused') AND (
   t.category IN (SELECT category_key FROM tree) OR
   CASE WHEN t.content_frozen_at IS NOT NULL THEN EXISTS (
     SELECT 1 FROM tournament_question_index i WHERE i.tournament_id=t.id AND i.category IN (SELECT category_key FROM tree))
   WHEN cardinality(t.question_pool_ids)>0 THEN EXISTS (
     SELECT 1 FROM questions q WHERE q.id=ANY(t.question_pool_ids) AND q.category IN (SELECT category_key FROM tree))
   ELSE t.category IN (SELECT category_key FROM ancestors) OR
     (t.category IS NULL AND EXISTS(SELECT 1 FROM tree WHERE tournament_category_private(category_key))) END)
 UNION ALL
 SELECT 'final',s.season_id,coalesce(season_rules(s.season_id)#>>'{name,en}','Online final'),replace(s.state,'_',' ')
 FROM season_championships s WHERE s.config->>'delivery'='online' AND s.state NOT IN ('draft','completed','cancelled')
 AND s.config#>>'{online,topicKey}' IN (SELECT category_key FROM tree)
 UNION ALL
 SELECT 'season',s.id,coalesce(r.rules#>>'{name,en}','Season'),s.lifecycle
 FROM seasons s JOIN season_rule_revisions r ON r.season_id=s.id AND r.revision=s.rules_revision
 WHERE s.schema_version=1 AND s.lifecycle IN ('scheduled','active','settling') AND EXISTS (
   SELECT 1 FROM jsonb_array_elements(r.rules->'topics') topic JOIN tree ON tree.id::text=topic->>'id')
$$;

CREATE OR REPLACE FUNCTION guard_tournament_topic_visibility() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE dep record; affected text[];
BEGIN
 IF ROW(NEW.tournament_only,NEW.parent_id,NEW.is_active) IS NOT DISTINCT FROM ROW(OLD.tournament_only,OLD.parent_id,OLD.is_active) THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(66001);
 IF NEW.is_active=OLD.is_active AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id AND EXISTS (
   SELECT 1 FROM categories p WHERE p.id=NEW.parent_id AND tournament_category_private(p.category_key)) THEN RETURN NEW; END IF;
 SELECT d.* INTO dep FROM topic_bank_dependencies(OLD.id) d
 WHERE NOT (d.kind='season' AND OLD.is_active AND NOT NEW.is_active
   AND ROW(NEW.parent_id,NEW.tournament_only) IS NOT DISTINCT FROM ROW(OLD.parent_id,OLD.tournament_only)
   AND EXISTS (SELECT 1 FROM seasons s WHERE s.id=d.id AND s.admissions_paused AND length(coalesce(s.pause_reason,''))>=5))
 ORDER BY d.kind,d.label,d.id LIMIT 1;
 IF FOUND THEN
   IF dep.kind='season' THEN RAISE EXCEPTION 'SEASON_PUBLISHED_TOPIC_DEPENDENCY'; END IF;
   RAISE EXCEPTION 'TOURNAMENT_BANK_RESERVED';
 END IF;
 WITH RECURSIVE tree AS (
   SELECT OLD.id AS id,OLD.category_key AS category_key UNION SELECT c.id,c.category_key FROM categories c JOIN tree ON c.parent_id=tree.id
 ), changed AS (
   SELECT category_key FROM tree UNION
   SELECT other.category FROM questions q JOIN questions other USING(selection_key) WHERE q.category IN (SELECT category_key FROM tree)
 )
 SELECT array_agg(category_key) INTO affected FROM changed;
 UPDATE question_bank_revisions SET revision=revision+1 WHERE category=ANY(affected);
 PERFORM schedule_bank_content_checks(affected);
 RETURN NEW;
END $$;

DROP TRIGGER tournament_topic_visibility ON categories;
CREATE TRIGGER tournament_topic_visibility BEFORE UPDATE OF tournament_only,parent_id,is_active ON categories FOR EACH ROW EXECUTE FUNCTION guard_tournament_topic_visibility();

-- Tree integrity is checked for every writer. Reservation policy lives in
-- guard_tournament_topic_visibility, including archives of explicitly picked pools.
CREATE OR REPLACE FUNCTION protect_topic_availability() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(66001);
 IF NEW.is_active AND NEW.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM categories WHERE id=NEW.parent_id AND is_active) THEN
   RAISE EXCEPTION 'Choose an active parent topic';
 END IF;
 IF TG_OP='UPDATE' AND OLD.is_active AND NOT NEW.is_active AND EXISTS(SELECT 1 FROM categories WHERE parent_id=NEW.id AND is_active) THEN
   RAISE EXCEPTION 'Move or archive active child topics first';
 END IF;
 RETURN NEW;
END $$;

-- Recheck after a staged replacement or multi-row edit has reached its final state.
CREATE TABLE event_bank_pending_checks (transaction_id bigint NOT NULL,kind text NOT NULL,event_id uuid NOT NULL,PRIMARY KEY(transaction_id,kind,event_id));
CREATE FUNCTION validate_pending_event_bank() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; info jsonb; final season_championships%ROWTYPE;
BEGIN
 IF NEW.kind='final' THEN
   SELECT * INTO final FROM season_championships WHERE season_id=NEW.event_id
     AND config->>'delivery'='online' AND state NOT IN ('draft','completed','cancelled')
     AND NOT EXISTS(SELECT 1 FROM tournaments t WHERE t.id=season_championships.tournament_id AND t.content_frozen_at IS NOT NULL);
   IF FOUND THEN PERFORM season_online_championship_ready(final.season_id,final.config); END IF;
 ELSIF NEW.kind='season' THEN
   IF EXISTS(SELECT 1 FROM seasons WHERE id=NEW.event_id AND lifecycle IN ('scheduled','active')
     AND NOT admissions_paused AND NOT season_topics_ready(season_rules(id))) THEN RAISE EXCEPTION 'SEASON_PUBLISHED_TOPIC_DEPENDENCY'; END IF;
 ELSE
 SELECT * INTO e FROM tournaments WHERE id=NEW.event_id AND status IN ('upcoming','registration') AND content_frozen_at IS NULL;
 IF FOUND THEN
   info=event_bank_readiness(e.category,e.question_pool_ids,e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END,e.bank_policy);
   IF NOT (info->>'ready')::boolean THEN RAISE EXCEPTION 'SCHEDULED_BANK_UNREADY'; END IF;
 END IF;
 END IF;
 DELETE FROM event_bank_pending_checks WHERE transaction_id=NEW.transaction_id AND kind=NEW.kind AND event_id=NEW.event_id;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER validate_event_bank_at_commit AFTER INSERT ON event_bank_pending_checks
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_pending_event_bank();

CREATE FUNCTION schedule_bank_content_checks(p_categories text[]) RETURNS void LANGUAGE sql AS $$
 WITH RECURSIVE ancestors AS (
   SELECT category_key,parent_id FROM categories WHERE category_key=ANY(p_categories)
   UNION SELECT c.category_key,c.parent_id FROM categories c JOIN ancestors a ON c.id=a.parent_id
 )
 INSERT INTO event_bank_pending_checks SELECT txid_current(),'tournament',id FROM tournaments t
 WHERE t.status IN ('upcoming','registration') AND t.content_frozen_at IS NULL AND (t.category IS NULL OR t.category IN (SELECT category_key FROM ancestors))
 UNION ALL SELECT txid_current(),'final',s.season_id FROM season_championships s
 WHERE s.config->>'delivery'='online' AND s.state NOT IN ('draft','completed','cancelled')
   AND s.config#>>'{online,topicKey}'=ANY(p_categories)
   AND NOT EXISTS(SELECT 1 FROM tournaments t WHERE t.id=s.tournament_id AND t.content_frozen_at IS NOT NULL)
 UNION ALL SELECT txid_current(),'season',s.id FROM seasons s JOIN season_rule_revisions r ON r.season_id=s.id AND r.revision=s.rules_revision
 WHERE s.schema_version=1 AND s.lifecycle IN ('scheduled','active') AND NOT s.admissions_paused AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(r.rules->'topics') topic WHERE topic->>'key'=ANY(p_categories))
 ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION check_edited_event_banks() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE affected text[];
BEGIN
 IF NOT EXISTS (SELECT 1 FROM tournaments WHERE status IN ('registration','upcoming') AND content_frozen_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM seasons WHERE schema_version=1 AND lifecycle IN ('scheduled','active'))
    AND NOT EXISTS (SELECT 1 FROM season_championships WHERE config->>'delivery'='online' AND state NOT IN ('draft','completed','cancelled'))
 THEN RETURN NULL; END IF;
 IF TG_OP='UPDATE' THEN
   WITH changed AS (
     SELECT o.category AS old_topic,n.category AS new_topic,o.selection_key AS old_key,n.selection_key AS new_key,
       o.is_active AND o.selection_valid AS previously_playable FROM old_rows o JOIN new_rows n USING(id)
     WHERE ROW(o.category,o.is_active,o.selection_valid,o.selection_key) IS DISTINCT FROM ROW(n.category,n.is_active,n.selection_valid,n.selection_key)
   ), affected_topics AS (
     SELECT old_topic AS topic FROM changed WHERE previously_playable UNION
     SELECT q.category FROM changed JOIN questions q ON q.selection_key=changed.new_key AND q.category<>changed.new_topic
      WHERE ROW(old_key,old_topic) IS DISTINCT FROM ROW(new_key,new_topic)
   ) SELECT array_agg(topic) INTO affected FROM affected_topics;
 ELSIF TG_OP='DELETE' THEN
   SELECT array_agg(DISTINCT category) INTO affected FROM old_rows WHERE is_active AND selection_valid;
 ELSE
   -- Inserts can disqualify a copy in another bank. New unique content only improves readiness.
   SELECT array_agg(DISTINCT q.category) INTO affected FROM new_rows n JOIN questions q ON q.selection_key=n.selection_key AND q.category<>n.category;
 END IF;
 IF cardinality(affected)>0 THEN PERFORM schedule_bank_content_checks(affected); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER guard_event_question_update AFTER UPDATE ON questions REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION check_edited_event_banks();
CREATE TRIGGER guard_event_question_delete AFTER DELETE ON questions REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION check_edited_event_banks();
CREATE TRIGGER guard_event_question_insert AFTER INSERT ON questions REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION check_edited_event_banks();

-- A frozen competition keeps its original content. Eligibility for a new game
-- also depends on whether that content has since been released to ordinary play.
CREATE FUNCTION event_frozen_bank(p_event uuid,p_ids uuid[] DEFAULT NULL) RETURNS SETOF tournament_question_index LANGUAGE plpgsql STABLE AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM tournaments WHERE id=p_event AND bank_policy='ordinary') THEN
   RETURN QUERY SELECT i.* FROM tournament_question_index i WHERE i.tournament_id=p_event AND (p_ids IS NULL OR i.question_id=ANY(p_ids))
    AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.selection_key=i.selection_key AND tournament_category_private(q.category))
    AND NOT EXISTS (SELECT 1 FROM tournament_question_index other JOIN tournaments t ON t.id=other.tournament_id
      WHERE t.bank_policy='private' AND t.status IN ('upcoming','registration','in_progress','paused') AND other.selection_key=i.selection_key);
 ELSE
   RETURN QUERY SELECT i.* FROM tournament_question_index i WHERE i.tournament_id=p_event AND (p_ids IS NULL OR i.question_id=ANY(p_ids))
    AND NOT EXISTS (SELECT 1 FROM public_question_exposures x WHERE x.selection_key=i.selection_key);
 END IF;
END $$;

CREATE FUNCTION admit_frozen_event_questions(p_event uuid,p_ids uuid[]) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(66001);
 IF cardinality(p_ids) IS NULL OR cardinality(p_ids)=0 OR
   (SELECT count(*) FROM event_frozen_bank(p_event,p_ids))<>cardinality(p_ids) THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM tournaments WHERE id=p_event AND bank_policy='ordinary') THEN
   INSERT INTO public_question_exposures(selection_key)
    SELECT DISTINCT selection_key FROM tournament_question_index WHERE tournament_id=p_event AND question_id=ANY(p_ids)
    ON CONFLICT DO NOTHING;
 END IF;
 RETURN true;
END $$;
CREATE INDEX tournament_bank_content_lookup ON tournament_question_index(selection_key,tournament_id);

-- Reuse the same eligible frozen content during replay review and match start.
DO $migration$
DECLARE previous text; updated text;
BEGIN
  updated := pg_get_functiondef('tournament_start_candidates(uuid,text,uuid[])'::regprocedure);
  previous := updated;
  updated := replace(previous, $old$JOIN tournament_question_index i USING(tournament_id)$old$, $new$CROSS JOIN LATERAL event_frozen_bank(p.tournament_id) i$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of tournament_start_candidates(uuid,text,uuid[])'; END IF;
  EXECUTE updated;
END $migration$;
DO $migration$
DECLARE previous text; updated text;
BEGIN
  updated := pg_get_functiondef('tournament_replay_impact(uuid,uuid,text,timestamptz,timestamptz)'::regprocedure);
  previous := updated;
  updated := replace(previous, $old$question_selection_key(q.content)$old$, $new$q.selection_key$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of tournament_replay_impact(uuid,uuid,text,timestamptz,timestamptz)'; END IF;
  previous := updated;
  updated := replace(previous, $old$FROM tournament_question_snapshots q$old$, $new$FROM event_frozen_bank(p_event) q$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of tournament_replay_impact(uuid,uuid,text,timestamptz,timestamptz)'; END IF;
  EXECUTE updated;
END $migration$;
DO $migration$
DECLARE previous text; updated text;
BEGIN
  updated := pg_get_functiondef('tournament_operations_maintenance(integer)'::regprocedure);
  previous := updated;
  updated := replace(previous, $old$WHERE event_ops.enabled AND t.status IN('in_progress','paused') AND event_ops.outage_at IS NULL$old$, $new$WHERE event_ops.enabled AND t.status IN('in_progress','paused') AND event_ops.outage_at IS NULL AND event_ops.held_reason IS NULL
   AND (event_ops.publication_state NOT IN ('provisional','published')
     OR EXISTS (SELECT 1 FROM tournament_cases c WHERE c.tournament_id=t.id AND c.status='open')
     OR EXISTS (SELECT 1 FROM tournament_matches pending_match WHERE pending_match.tournament_id=t.id AND
       (pending_match.status NOT IN ('completed','bye','forfeit','cancelled') OR pending_match.appeal_until>greatest(previous,event_ops.created_at))))$new$);
  IF updated = previous THEN RAISE EXCEPTION 'Unexpected definition of tournament_operations_maintenance(integer)'; END IF;
  EXECUTE updated;
END $migration$;
