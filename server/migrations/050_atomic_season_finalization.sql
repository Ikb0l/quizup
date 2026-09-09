-- Called as one statement: never issue BEGIN/COMMIT via separate Nakama SQL calls.
CREATE OR REPLACE FUNCTION finalize_quiz_season(target_season_id uuid)
RETURNS TABLE(season_name text, players_ranked integer, already_ended boolean)
LANGUAGE plpgsql AS $$
DECLARE
  season_row seasons%ROWTYPE;
  tier record;
BEGIN
  SELECT * INTO season_row FROM seasons WHERE id = target_season_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Season not found'; END IF;
  IF season_row.rewards_distributed THEN
    RETURN QUERY SELECT season_row.name::text, count(*)::int, true
      FROM season_rankings WHERE season_id = target_season_id AND final_rank IS NOT NULL;
    RETURN;
  END IF;

  PERFORM id FROM season_rankings WHERE season_id = target_season_id ORDER BY id FOR UPDATE;
  UPDATE season_rankings sr SET final_rank = ranked.rank, reward_tier = NULL
  FROM (SELECT id, row_number() OVER (ORDER BY mmr DESC, id) AS rank
        FROM season_rankings WHERE season_id = target_season_id) ranked
  WHERE sr.id = ranked.id;

  -- Rank tiers take precedence over participation tiers. Stable order for overlaps.
  FOR tier IN SELECT key, value FROM jsonb_each(season_row.reward_config) ORDER BY key LOOP
    IF (tier.value->>'min_rank')::integer > 0 AND (tier.value->>'max_rank')::integer > 0 THEN
      UPDATE season_rankings SET reward_tier = tier.key
      WHERE season_id = target_season_id
        AND final_rank BETWEEN (tier.value->>'min_rank')::integer AND (tier.value->>'max_rank')::integer;
    END IF;
  END LOOP;
  FOR tier IN SELECT key, value FROM jsonb_each(season_row.reward_config) ORDER BY key LOOP
    IF NOT (tier.value ? 'min_rank' AND tier.value ? 'max_rank') AND (tier.value->>'min_games')::integer > 0 THEN
      UPDATE season_rankings SET reward_tier = tier.key
      WHERE season_id = target_season_id AND reward_tier IS NULL
        AND games_played >= (tier.value->>'min_games')::integer;
    END IF;
  END LOOP;

  UPDATE seasons SET is_active = false, rewards_distributed = true WHERE id = target_season_id;
  RETURN QUERY SELECT season_row.name::text, count(*)::int, false
    FROM season_rankings WHERE season_id = target_season_id AND final_rank IS NOT NULL;
END;
$$;
