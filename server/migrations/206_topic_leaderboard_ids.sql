-- An all-time board for e.g. history_daily formerly shared the ID of the
-- daily history board. Project the all-time board from canonical topic ratings.
-- Never copy records from a potentially mixed period or change a player rating.
DO $migration$
DECLARE
  topic record;
  original text;
  destination text;
BEGIN
  IF to_regclass('leaderboard') IS NULL OR to_regclass('leaderboard_record') IS NULL THEN
    RETURN;
  END IF;
  FOR topic IN
    SELECT category_key AS key FROM categories
    WHERE category_key ~ '_(daily|weekly|monthly)$'
  LOOP
    original := 'category_' || topic.key;
    destination := original || ':all';

    INSERT INTO leaderboard(id,authoritative,sort_order,operator,enable_ranks)
      VALUES(destination,true,1,1,false)
      ON CONFLICT (id) DO NOTHING;

    INSERT INTO leaderboard_record(leaderboard_id,owner_id,username,score)
      SELECT destination,s.user_id,tournament_player_name(s.user_id),round(competition_number(s.value->topic.key->'mmr'))::bigint
      FROM storage s JOIN users u ON u.id=s.user_id
      WHERE s.collection='player_data' AND s.key='category_mmr'
        AND competition_number(s.value->topic.key->'mmr') BETWEEN 0 AND 10000
      ON CONFLICT DO NOTHING;

    -- If the longer key was created first, the old board may still be
    -- all-time. Reserve it for its period before the runtime loads the cache.
    -- Existing rows and their original expiry timestamps stay intact.
    UPDATE leaderboard
    SET reset_schedule=CASE
      WHEN topic.key ~ '_daily$' THEN '0 0 * * *'
      WHEN topic.key ~ '_weekly$' THEN '0 0 * * 1'
      ELSE '0 0 1 * *'
    END
    WHERE id=original AND reset_schedule IS NULL;
  END LOOP;
END $migration$;
