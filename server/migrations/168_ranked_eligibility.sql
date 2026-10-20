-- Ordinary ranked admission has its own policy. Do not replace tournament or
-- season predicates: published tournament rules and season opt-outs keep their
-- existing meaning. The caller passes the whole pair for one consistent read.
CREATE FUNCTION ranked_account_eligibility(p_users uuid[])
RETURNS TABLE(user_id uuid, eligible boolean) LANGUAGE sql STABLE AS $$
 SELECT requested.id,
  u.id IS NOT NULL
  AND u.disable_time IS NOT DISTINCT FROM to_timestamp(0)
  AND NOT (
   coalesce(lower(btrim(u.metadata->>'isBot')) IN('true','1'),false)
   OR coalesce(lower(btrim(u.metadata->>'is_bot')) IN('true','1'),false)
   OR coalesce(lower(btrim(u.metadata->>'isTestAccount')) IN('true','1'),false)
   OR coalesce(lower(btrim(u.metadata->>'is_test_account')) IN('true','1'),false)
   OR coalesce(lower(btrim(u.metadata->>'isQA')) IN('true','1'),false)
  )
  AND NOT EXISTS(SELECT 1 FROM user_bans b WHERE b.user_id=requested.id AND b.is_active
   AND (b.is_permanent OR b.expires_at IS NULL OR b.expires_at>now()))
 FROM (SELECT DISTINCT unnest(p_users) AS id) requested
 LEFT JOIN users u ON u.id=requested.id
$$;

COMMENT ON FUNCTION ranked_account_eligibility(uuid[]) IS
 'Batched authoritative ordinary ranked admission; explicit flags, disabled/missing accounts, and active unexpired bans only. No season opt-out or inferred identity policy.';
