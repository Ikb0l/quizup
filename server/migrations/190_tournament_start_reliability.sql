-- Keep match starts off the large JSON content rows. Build the same compact
-- projection when a bracket freezes its questions and for existing brackets.
SET LOCAL lock_timeout = '4s';
CREATE TABLE tournament_question_index (
  tournament_id uuid NOT NULL,
  question_id uuid NOT NULL,
  category text NOT NULL,
  selection_key text,
  family_key text,
  difficulty text,
  PRIMARY KEY (tournament_id,question_id),
  FOREIGN KEY (tournament_id,question_id)
    REFERENCES tournament_question_snapshots(tournament_id,question_id)
    ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX tournament_question_index_category ON tournament_question_index(tournament_id,category,selection_key);
CREATE FUNCTION tournament_index_frozen_questions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO tournament_question_index
    SELECT tournament_id, question_id, category,
      coalesce(nullif(content->>'selection_key',''),question_selection_key(content)),
      content->>'family_key',content->>'difficulty' FROM new_questions
    ON CONFLICT (tournament_id,question_id) DO UPDATE SET
      category=excluded.category, selection_key=excluded.selection_key,
      family_key=excluded.family_key, difficulty=excluded.difficulty;
  RETURN NULL;
END $$;
CREATE TRIGGER tournament_index_snapshot_insert AFTER INSERT ON tournament_question_snapshots
  REFERENCING NEW TABLE AS new_questions FOR EACH STATEMENT EXECUTE FUNCTION tournament_index_frozen_questions();
CREATE TRIGGER tournament_index_snapshot_update AFTER UPDATE ON tournament_question_snapshots
  REFERENCING NEW TABLE AS new_questions FOR EACH STATEMENT EXECUTE FUNCTION tournament_index_frozen_questions();
INSERT INTO tournament_question_index
  SELECT tournament_id, question_id, category,
    coalesce(nullif(content->>'selection_key',''),question_selection_key(content)),
    content->>'family_key',content->>'difficulty' FROM tournament_question_snapshots;

CREATE FUNCTION tournament_start_candidates(p_match uuid,p_category text,p_excluded uuid[])
RETURNS SETOF tournament_question_index LANGUAGE sql STABLE AS $$
  WITH pairing AS MATERIALIZED (
    SELECT m.tournament_id,p1.user_id AS u1,p2.user_id AS u2
    FROM tournament_matches m
    JOIN tournament_participants p1 ON p1.id=m.player1_participant_id
    JOIN tournament_participants p2 ON p2.id=m.player2_participant_id
    WHERE m.id=p_match
  ), unavailable AS MATERIALIZED (
    SELECT x.selection_key FROM pairing p JOIN tournament_question_exposures x
      ON x.tournament_id=p.tournament_id AND x.user_id IN(p.u1,p.u2)
    UNION SELECT i.selection_key FROM pairing p JOIN tournament_question_index i
      ON i.tournament_id=p.tournament_id AND i.question_id=ANY(p_excluded)
  )
  SELECT i.* FROM pairing p JOIN tournament_question_index i USING(tournament_id)
  WHERE (p_category IS NULL OR i.category=p_category) AND i.selection_key IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM unavailable u WHERE u.selection_key=i.selection_key)
$$;

-- Attempts use the existing fenced start token, so a replay gets a new reserve.
CREATE TABLE tournament_question_reserves (
  match_id uuid NOT NULL REFERENCES tournament_matches(id) ON DELETE CASCADE,
  start_token text NOT NULL,
  question_ids uuid[] NOT NULL,
  PRIMARY KEY(match_id,start_token)
);

-- The reviewed deletion policy lists derived tables whose rows can cascade.
DO $$
DECLARE definition text; amended text;
BEGIN
  definition := pg_get_functiondef('competition_removal_impact(text,uuid)'::regprocedure);
  amended := replace(definition,'''tournament_question_snapshots'',','''tournament_question_snapshots'',''tournament_question_index'',');
  IF amended = definition THEN RAISE EXCEPTION 'Unexpected competition removal policy'; END IF;
  EXECUTE amended;
END $$;

ALTER TABLE tournament_matches
  ADD COLUMN start_retry_at timestamptz,
  ADD COLUMN start_retries integer NOT NULL DEFAULT 0;

