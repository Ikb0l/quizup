-- Credential establishment and referral admission are one transaction. Account/storage
-- creation is external to PostgreSQL and is retried separately by the login bootstrap.
CREATE OR REPLACE FUNCTION register_web_credentials(
  p_user_id uuid, p_nickname text, p_password_hash text, p_password_salt text, p_referral_id uuid
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE admitted_id uuid;
BEGIN
  UPDATE referral_codes SET current_uses = current_uses + 1
  WHERE id = p_referral_id AND is_active = true AND current_uses < max_uses
    AND (expires_at IS NULL OR expires_at > now())
  RETURNING id INTO admitted_id;
  IF admitted_id IS NULL THEN RAISE EXCEPTION 'Referral code is unavailable'; END IF;

  INSERT INTO web_credentials(user_id,nickname,password_hash,password_salt,referral_code_used)
  VALUES(p_user_id,p_nickname,p_password_hash,p_password_salt,p_referral_id);
  INSERT INTO referral_usage(code_id,user_id) VALUES(p_referral_id,p_user_id);
  RETURN p_user_id;
END;
$$;

-- A retry returns the existing personal code. Collisions roll back both inserts.
CREATE OR REPLACE FUNCTION ensure_user_referral_code(p_user_id uuid,p_code text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE existing_code text; new_code_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('user-referral:' || p_user_id::text,0));
  SELECT r.code INTO existing_code FROM user_referral_codes u
  JOIN referral_codes r ON r.id=u.referral_code_id WHERE u.user_id=p_user_id;
  IF existing_code IS NOT NULL THEN RETURN existing_code; END IF;
  INSERT INTO referral_codes(code,creator_id,creator_type,max_uses,current_uses,is_active)
  VALUES(p_code,p_user_id,'user',10,0,true) RETURNING id INTO new_code_id;
  INSERT INTO user_referral_codes(user_id,referral_code_id) VALUES(p_user_id,new_code_id);
  RETURN p_code;
END;
$$;
