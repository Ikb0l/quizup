-- Each SQL mutation and its row audit share one PostgreSQL transaction. This
-- function is called only with server-owned SQL templates, after RPC authorization.
CREATE TABLE IF NOT EXISTS admin_mutation_receipts (
  actor_id uuid NOT NULL,
  operation_id uuid NOT NULL,
  step integer NOT NULL,
  action_type text NOT NULL,
  request_hash text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_id,operation_id,step)
);

CREATE OR REPLACE FUNCTION audit_admin_row_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor text := current_setting('quizzy.admin_actor',true);
  operation text := current_setting('quizzy.admin_operation',true);
  before_row jsonb; after_row jsonb; target jsonb;
BEGIN
  IF actor IS NULL OR actor='' OR operation IS NULL OR operation='' THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' THEN before_row=to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN after_row=to_jsonb(NEW); END IF;
  target=coalesce(after_row,before_row);
  -- Configuration credentials do not belong in an audit export.
  IF TG_TABLE_NAME='game_config' AND coalesce(target->>'config_key','') ~* '(token|secret|password|pepper|api.?key|private.?key|credential)' THEN
    IF before_row IS NOT NULL THEN before_row=jsonb_set(before_row,'{config_value}','"[redacted]"'); END IF;
    IF after_row IS NOT NULL THEN after_row=jsonb_set(after_row,'{config_value}','"[redacted]"'); END IF;
  END IF;
  INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value,metadata)
  VALUES(actor::uuid,nullif(current_setting('quizzy.admin_telegram',true),'')::bigint,
    left(current_setting('quizzy.admin_action',true),50),TG_TABLE_NAME,
    coalesce(target->>'id',target->>'config_key',target->>'user_id',''),before_row,after_row,
    jsonb_build_object('operationId',operation,'step',current_setting('quizzy.admin_step',true)::integer,
      'mutation',TG_OP,'authoritative',true,'reason',nullif(current_setting('quizzy.admin_reason',true),'')));
  RETURN NULL;
END;
$$;
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['questions','categories','rank_tiers','game_config','tournaments','tournament_participants','tournament_matches','tournament_waitlist','user_bans'] LOOP
    IF to_regclass(table_name) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS admin_mutation_row_audit ON %I',table_name);
      EXECUTE format('CREATE TRIGGER admin_mutation_row_audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION audit_admin_row_change()',table_name);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION execute_admin_mutation(
  p_actor uuid,p_telegram bigint,p_operation uuid,p_step integer,p_action text,
  p_sql text,p_parameters jsonb,p_returns_rows boolean,p_reason text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE fingerprint text; previous admin_mutation_receipts%ROWTYPE; bound_sql text='';
  fragment text[]; parameter_index integer; parameter jsonb; literal text;
  returned record; result_rows jsonb='[]'; affected bigint=0; response jsonb;
  context_names text[]=ARRAY['quizzy.admin_actor','quizzy.admin_telegram','quizzy.admin_operation','quizzy.admin_step','quizzy.admin_action','quizzy.admin_reason'];
  old_context text[]; context_index integer;
BEGIN
  IF jsonb_typeof(p_parameters)<>'array' OR p_actor IS NULL OR p_operation IS NULL OR p_step<0 THEN
    RAISE EXCEPTION 'Invalid admin mutation context';
  END IF;
  fingerprint=md5(jsonb_build_array(p_action,p_sql,p_parameters,p_returns_rows,p_reason)::text);
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text || ':' || p_operation::text || ':' || p_step::text,0));
  SELECT * INTO previous FROM admin_mutation_receipts WHERE actor_id=p_actor AND operation_id=p_operation AND step=p_step;
  IF FOUND THEN
    IF previous.request_hash<>fingerprint THEN RAISE EXCEPTION 'Admin operation identity reused for a different mutation'; END IF;
    RETURN previous.result;
  END IF;

  -- Substitute tokens from the original trusted template once. Values inserted
  -- into the statement are never rescanned, and quote_nullable handles escaping.
  FOR fragment IN SELECT regexp_matches(p_sql,'(\$[1-9][0-9]*|[^$]+|\$)','g') LOOP
    IF fragment[1] ~ '^\$[1-9][0-9]*$' THEN
      parameter_index=substring(fragment[1] from 2)::integer-1;
      IF parameter_index>=jsonb_array_length(p_parameters) THEN RAISE EXCEPTION 'Missing SQL parameter'; END IF;
      parameter=p_parameters->parameter_index;
      IF jsonb_typeof(parameter)='array' AND jsonb_array_length(parameter)=0 THEN
        literal=quote_literal('{}');
      ELSIF jsonb_typeof(parameter)='array' THEN
        SELECT quote_nullable(array_agg(value #>> '{}')::text) INTO literal FROM jsonb_array_elements(parameter);
        literal=coalesce(literal,quote_literal('{}'));
      ELSE
        literal=quote_nullable(parameter #>> '{}');
      END IF;
      bound_sql=bound_sql || literal;
    ELSE bound_sql=bound_sql || fragment[1]; END IF;
  END LOOP;

  FOR context_index IN 1..array_length(context_names,1) LOOP
    old_context[context_index]=current_setting(context_names[context_index],true);
  END LOOP;
  PERFORM set_config('quizzy.admin_actor',p_actor::text,true);
  PERFORM set_config('quizzy.admin_telegram',coalesce(p_telegram::text,''),true);
  PERFORM set_config('quizzy.admin_operation',p_operation::text,true);
  PERFORM set_config('quizzy.admin_step',p_step::text,true);
  PERFORM set_config('quizzy.admin_action',p_action,true);
  PERFORM set_config('quizzy.admin_reason',coalesce(p_reason,''),true);
  IF p_returns_rows THEN
    FOR returned IN EXECUTE bound_sql LOOP
      result_rows=result_rows || jsonb_build_array(to_jsonb(returned));
      affected=affected+1;
    END LOOP;
  ELSE
    EXECUTE bound_sql;
    GET DIAGNOSTICS affected = ROW_COUNT;
  END IF;
  response=jsonb_build_object('rows',result_rows,'rowsAffected',affected);
  INSERT INTO admin_mutation_receipts(actor_id,operation_id,step,action_type,request_hash,result)
  VALUES(p_actor,p_operation,p_step,p_action,fingerprint,response);
  FOR context_index IN 1..array_length(context_names,1) LOOP
    PERFORM set_config(context_names[context_index],coalesce(old_context[context_index],''),true);
  END LOOP;
  RETURN response;
END;
$$;

-- Storage effects remain the authoritative MMR fact. This reporting projection
-- can be retried independently without another adjustment/audit row.
ALTER TABLE IF EXISTS mmr_adjustments ADD COLUMN IF NOT EXISTS operation_id text;
DO $$ BEGIN
  IF to_regclass('mmr_adjustments') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS mmr_adjustments_actor_operation
      ON mmr_adjustments(adjusted_by,operation_id) WHERE operation_id IS NOT NULL;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION project_admin_mmr_adjustment(
  p_actor uuid,p_admin_telegram bigint,p_user uuid,p_user_telegram bigint,
  p_old double precision,p_new double precision,p_reason text,p_operation text
) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE inserted_id uuid;
BEGIN
  INSERT INTO mmr_adjustments(user_id,user_telegram_id,adjusted_by,old_mmr,new_mmr,adjustment,reason,operation_id)
  VALUES(p_user,p_user_telegram,p_actor,p_old,p_new,p_new-p_old,p_reason,p_operation)
  ON CONFLICT(adjusted_by,operation_id) WHERE operation_id IS NOT NULL DO NOTHING RETURNING id INTO inserted_id;
  IF inserted_id IS NULL THEN RETURN false; END IF;
  INSERT INTO admin_audit_log(admin_id,admin_telegram_id,action_type,target_type,target_id,old_value,new_value,metadata)
  VALUES(p_actor,p_admin_telegram,'mmr_adjust','user',p_user::text,
    jsonb_build_object('mmr',p_old),jsonb_build_object('mmr',p_new,'reason',p_reason),
    jsonb_build_object('operationId',p_operation,'authoritativeSource','player_data/storage_effects'));
  RETURN true;
END;
$$;
