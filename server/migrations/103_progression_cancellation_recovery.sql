-- Runtime cancellation outcomes must be durably captured too. They remain
-- ineligible for XP under apply_progression_source's existing reward rules.
DO $$
DECLARE definition text;
        previous text := '''insufficient_questions'',''cancelled''';
        replacement text := '''insufficient_questions'',''media_unavailable'',''tournament_cancelled'',''configuration_unavailable'',''ranked_reset'',''cancelled''';
BEGIN
  definition := pg_get_functiondef('capture_progression_sources(jsonb,jsonb)'::regprocedure);
  IF position(previous IN definition)=0 THEN
    RAISE EXCEPTION 'Unexpected progression capture validator; review cancellation compatibility';
  END IF;
  EXECUTE replace(definition,previous,replacement);
END $$;

-- Repair detached identities only where the exact original category UUID still
-- exists. Preserve historical identities for genuinely deleted topics, labels,
-- aliases, all question facts, receipts, earned XP and ratings.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM progression_topic_identity p JOIN categories c ON c.id=p.id
    WHERE p.category_id IS NOT NULL AND p.category_id<>c.id
  ) OR EXISTS (
    SELECT 1 FROM progression_topic_identity p JOIN categories c ON c.id=p.id
    JOIN progression_topic_identity other ON other.category_id=c.id AND other.id<>p.id
  ) THEN RAISE EXCEPTION 'Conflicting progression identity ownership requires review'; END IF;
END $$;
UPDATE progression_topic_identity p
SET category_id=c.id,archived=NOT COALESCE(c.is_active,false),updated_at=now()
FROM categories c
WHERE p.id=c.id AND (p.category_id IS DISTINCT FROM c.id
  OR p.archived IS DISTINCT FROM NOT COALESCE(c.is_active,false));
