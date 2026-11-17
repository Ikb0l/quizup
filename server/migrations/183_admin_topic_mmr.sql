-- Topic MMR remains authoritative in player_data/category_mmr. These columns
-- make the SQL audit distinguish global and topic corrections without
-- rewriting existing global history.
ALTER TABLE mmr_adjustments
  ADD COLUMN IF NOT EXISTS rating_scope text NOT NULL DEFAULT 'global',
  ADD COLUMN IF NOT EXISTS category_id uuid,
  ADD COLUMN IF NOT EXISTS category_key varchar(50),
  ADD COLUMN IF NOT EXISTS category_name varchar(100),
  ADD COLUMN IF NOT EXISTS is_initialization boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS policy_mode text,
  ADD COLUMN IF NOT EXISTS policy_version text;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'mmr_adjustments_rating_scope_check'
      AND conrelid = 'mmr_adjustments'::regclass
  ) THEN
    ALTER TABLE mmr_adjustments
      ADD CONSTRAINT mmr_adjustments_rating_scope_check
      CHECK (
        (rating_scope = 'global'
          AND category_id IS NULL
          AND category_key IS NULL
          AND category_name IS NULL
          AND is_initialization = false
          AND policy_mode IS NULL
          AND policy_version IS NULL)
        OR
        (rating_scope = 'topic'
          AND category_key IS NOT NULL
          AND category_name IS NOT NULL
          AND policy_mode IN ('learning', 'topic', 'global'))
      );
  END IF;
END $$;

CREATE OR REPLACE FUNCTION project_admin_topic_mmr_adjustment(
  p_actor uuid,
  p_admin_telegram bigint,
  p_user uuid,
  p_user_telegram bigint,
  p_old_mmr integer,
  p_new_mmr integer,
  p_reason text,
  p_operation text,
  p_category_id uuid,
  p_category_key text,
  p_category_name text,
  p_initialization boolean,
  p_policy_mode text,
  p_policy_version text,
  p_applied_at bigint
) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
  inserted_id uuid;
  existing mmr_adjustments%ROWTYPE;
  adjustment_time timestamptz;
BEGIN
  adjustment_time := CASE
    WHEN p_applied_at > 0 THEN to_timestamp(p_applied_at / 1000.0)
    ELSE now()
  END;

  INSERT INTO mmr_adjustments(
    user_id,user_telegram_id,adjusted_by,old_mmr,new_mmr,adjustment,reason,operation_id,
    rating_scope,category_id,category_key,category_name,is_initialization,policy_mode,
    policy_version,created_at
  )
  VALUES(
    p_user,p_user_telegram,p_actor,p_old_mmr,p_new_mmr,p_new_mmr-p_old_mmr,p_reason,p_operation,
    'topic',p_category_id,p_category_key,p_category_name,p_initialization,p_policy_mode,
    p_policy_version,adjustment_time
  )
  ON CONFLICT(adjusted_by,operation_id) WHERE operation_id IS NOT NULL
  DO NOTHING
  RETURNING id INTO inserted_id;

  IF inserted_id IS NULL THEN
    SELECT * INTO existing
    FROM mmr_adjustments
    WHERE adjusted_by = p_actor AND operation_id = p_operation;
    IF NOT FOUND
      OR existing.user_id IS DISTINCT FROM p_user
      OR existing.rating_scope IS DISTINCT FROM 'topic'
      OR existing.category_id IS DISTINCT FROM p_category_id
      OR existing.category_key IS DISTINCT FROM p_category_key
      OR existing.category_name IS DISTINCT FROM p_category_name
      OR existing.old_mmr IS DISTINCT FROM p_old_mmr
      OR existing.new_mmr IS DISTINCT FROM p_new_mmr
      OR existing.reason IS DISTINCT FROM p_reason
      OR existing.is_initialization IS DISTINCT FROM p_initialization
      OR existing.policy_mode IS DISTINCT FROM p_policy_mode
      OR existing.policy_version IS DISTINCT FROM p_policy_version THEN
      RAISE EXCEPTION 'Admin operation identity was reused for a different topic MMR adjustment';
    END IF;
    RETURN false;
  END IF;

  INSERT INTO admin_audit_log(
    admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value,metadata,created_at
  )
  VALUES(
    p_actor,p_admin_telegram,'topic_mmr_adjust','user',p_user::text,
    jsonb_build_object(
      'ratingScope','topic','categoryId',p_category_id,'categoryKey',p_category_key,
      'categoryName',p_category_name,'mmr',p_old_mmr
    ),
    jsonb_build_object(
      'ratingScope','topic','categoryId',p_category_id,'categoryKey',p_category_key,
      'categoryName',p_category_name,'mmr',p_new_mmr,'reason',p_reason,
      'initialization',p_initialization
    ),
    jsonb_build_object(
      'operationId',p_operation,'authoritativeSource','player_data/storage_effects',
      'policyMode',p_policy_mode,'policyVersion',p_policy_version
    ),
    adjustment_time
  );
  RETURN true;
END;
$$;
