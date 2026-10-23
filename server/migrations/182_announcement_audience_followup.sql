-- Invitation withdrawal/revocation retains its participant row as 'forfeited'.
-- Use the same admitted statuses as tournament capacity; keep played entrants
-- (eliminated/winner) eligible, but fail closed for departures and future states.
-- This predicate also protects announcement media and interaction RPCs.
CREATE OR REPLACE FUNCTION announcement_audience_matches(p jsonb, u uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT CASE p->'audience'->>'kind'
 WHEN 'everyone' THEN true
 WHEN 'users' THEN (p->'audience'->'userIds') ? u::text
 WHEN 'tournament' THEN EXISTS(SELECT 1 FROM tournament_participants t
   WHERE t.tournament_id=(p->'audience'->>'id')::uuid AND t.user_id=u
   AND t.status IN('registered','checked_in','active','eliminated','winner'))
 WHEN 'season' THEN EXISTS(SELECT 1 FROM season_entries e JOIN seasons s ON s.id=e.season_id WHERE e.season_id=(p->'audience'->>'id')::uuid AND e.user_id=u AND e.eligibility='eligible' AND s.removed_from_app_at IS NULL)
 ELSE false END
$$;
