-- Summarize authored and excluded content using the same scope as the picker.
CREATE FUNCTION event_bank_counts(p_topic text,p_pool uuid[],p_policy text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
 WITH RECURSIVE tree AS (
   SELECT id,category_key FROM categories WHERE is_active AND (p_topic IS NULL OR category_key=p_topic)
   UNION SELECT c.id,c.category_key FROM categories c JOIN tree a ON c.parent_id=a.id WHERE c.is_active
 ), bank AS (
   SELECT q.category,q.is_active,q.selection_valid,q.selection_key FROM questions q JOIN tree t ON t.category_key=q.category
   WHERE (p_pool IS NULL OR q.id=ANY(p_pool))
     AND CASE WHEN p_policy='ordinary' THEN public_category_available(t.category_key) ELSE tournament_category_private(t.category_key) END
 )
 SELECT jsonb_build_object('authored',count(*),'inactive',count(*) FILTER(WHERE NOT is_active),
   'invalid',count(*) FILTER(WHERE is_active AND NOT selection_valid),
   'unique',count(DISTINCT (category,selection_key)) FILTER(WHERE is_active AND selection_valid),
   'previouslyPublic',count(DISTINCT (category,selection_key)) FILTER(WHERE p_policy='private' AND is_active AND selection_valid AND x.selection_key IS NOT NULL))
 FROM bank LEFT JOIN public_question_exposures x USING(selection_key)
$$;

-- Backup pages may upload more small rows within the same request-byte limit.
DO $migration$
DECLARE definition text; updated text;
BEGIN
 definition=pg_get_functiondef('append_question_import_rows(uuid,uuid,jsonb)'::regprocedure);
 updated=replace(definition,'jsonb_array_length(p_rows) NOT BETWEEN 1 AND 50',
   'jsonb_array_length(p_rows) NOT BETWEEN 1 AND (CASE WHEN job.metadata->>''packageVersion''=''3'' THEN 250 ELSE 50 END)');
 IF definition=updated THEN RAISE EXCEPTION 'Unexpected import batch definition'; END IF;
 EXECUTE updated;
END $migration$;

-- A preview and the subsequent content update must serialize with event startup.
CREATE TRIGGER bank_delete_visibility_lock BEFORE DELETE ON questions
 FOR EACH STATEMENT EXECUTE FUNCTION lock_question_privacy_change();

-- Existing system-generated holds are obsolete only if the tournament had no
-- outstanding match, appeal or case during the outage. Preserve organizer holds.
UPDATE tournament_operations o SET outage_at=NULL,held_reason=NULL,revision=revision+1,updated_at=now()
WHERE o.publication_state='provisional' AND o.outage_at IS NOT NULL
 AND o.held_reason='Service interruption: review deadlines before resuming'
 AND EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=o.tournament_id)
 AND NOT EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=o.tournament_id AND
   (m.status NOT IN ('completed','bye','forfeit','cancelled') OR coalesce(m.completed_at,m.created_at)>o.outage_at OR m.appeal_until>o.outage_at))
 AND NOT EXISTS(SELECT 1 FROM tournament_cases c WHERE c.tournament_id=o.tournament_id AND (c.status='open' OR c.resolved_at>=o.outage_at));

CREATE FUNCTION event_budget_pool(p_topic text,p_pool uuid[],p_policy text,p_required integer) RETURNS integer LANGUAGE sql STABLE AS $$
 SELECT count(DISTINCT selection_key)::integer FROM (
   SELECT q.selection_key,count(*) OVER(PARTITION BY q.category) AS n FROM event_bank_questions(p_topic,p_pool,p_policy) q
 ) tracks WHERE n>=p_required
$$;

CREATE FUNCTION check_championship_bank_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.tournament_id IS NOT NULL AND EXISTS(SELECT 1 FROM tournaments WHERE id=NEW.tournament_id AND bank_policy<>'private') THEN
   RAISE EXCEPTION 'CHAMPIONSHIP_ONLINE_REQUIRES_PRIVATE_LEAF_TOPIC';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER championship_requires_private_event BEFORE INSERT OR UPDATE OF tournament_id ON season_championships
 FOR EACH ROW EXECUTE FUNCTION check_championship_bank_policy();
