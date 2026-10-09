CREATE OR REPLACE FUNCTION season_next_theme() RETURNS text LANGUAGE sql STABLE AS $$
 SELECT t.id FROM season_reward_themes t LEFT JOIN LATERAL (
  SELECT max(s.season_number) last_use FROM seasons s WHERE s.schema_version=1
   -- Unpublished cancelled drafts release the theme even after archival.
   -- A publicly promised theme remains part of the rotation history.
   AND ((s.lifecycle<>'cancelled' AND s.cancellation_reason IS NULL) OR EXISTS(
    SELECT 1 FROM season_rule_revisions published WHERE published.season_id=s.id AND published.published_at IS NOT NULL))
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(season_rules(s.id)->'rewards') r
    JOIN jsonb_array_elements(t.items) item ON item->>'id'=r->>'id')
 ) used ON true ORDER BY used.last_use NULLS FIRST,t.position LIMIT 1
$$;

ALTER FUNCTION season_workflow_detail(uuid) RENAME TO season_workflow_base_detail;
CREATE FUNCTION season_workflow_detail(p_season uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT season_workflow_base_detail(p_season)||jsonb_build_object('attention',jsonb_build_object(
  'jobs',(SELECT count(*) FROM season_jobs WHERE season_id=p_season AND state='review'),
  'notices',(SELECT count(*) FROM season_delivery_outbox WHERE season_id=p_season AND delivered_at IS NULL AND attempts>=8),
  'prizes',(SELECT count(*) FROM season_championship_fulfillments f JOIN season_championships c ON c.id=f.championship_id WHERE c.season_id=p_season AND f.state='pending')))
$$;
