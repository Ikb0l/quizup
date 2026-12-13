-- Qualification belongs to the ranked reset epoch. Already frozen tournament
-- snapshots and historic results retain the evidence they were published with.
CREATE OR REPLACE FUNCTION apply_ranked_reset_batch(p_id uuid,p_token uuid,p_limit integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE target uuid; processed_count integer:=0; next_value jsonb;
BEGIN
  PERFORM assert_ranked_reset_owner(p_id,p_token);
  PERFORM set_config('bk.ranked_reset_job',p_id::text,true);
  FOR target IN SELECT user_id FROM ranked_reset_targets WHERE job_id=p_id AND NOT processed
    ORDER BY user_id LIMIT LEAST(GREATEST(p_limit,1),100) FOR UPDATE
  LOOP
    SELECT (COALESCE(value,'{}'::jsonb) - 'qualification') || jsonb_build_object(
      'mmr',1000,'rd',350,'volatility',0.06,'gamesPlayed',0,'wins',0,'losses',0,
      'draws',0,'rankTier','bronze','peakMmr',1000)
      INTO next_value FROM storage WHERE collection='player_data' AND key='global_mmr' AND user_id=target;
    IF next_value IS NOT NULL THEN
      UPDATE storage SET value=next_value,version=md5(next_value::text),update_time=now()
      WHERE collection='player_data' AND key='global_mmr' AND user_id=target;
    END IF;
    UPDATE storage SET value='{}'::jsonb,version=md5('{}'),update_time=now()
      WHERE collection='player_data' AND key='category_mmr' AND user_id=target;
    UPDATE ranked_reset_targets SET processed=true WHERE job_id=p_id AND user_id=target;
    processed_count:=processed_count+1;
  END LOOP;
  UPDATE ranked_reset_jobs SET updated_at=now() WHERE id=p_id;
  RETURN processed_count;
END $$;

-- Derive the notice from the immutable original selection, not the current
-- qualifier state. Promotion may run before a delayed outbox delivery.
CREATE OR REPLACE FUNCTION deliver_tournament_qualification_notifications(batch_size integer, event_id uuid) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE o record; notification uuid; delivered integer=0;
BEGIN
  FOR o IN SELECT q.*,t.name,
    CASE WHEN q.event='checked_in' AND EXISTS(
      SELECT 1 FROM tournament_qualification_outbox original
       WHERE original.tournament_id=q.tournament_id AND original.version=q.version
         AND original.user_id=q.user_id AND original.event='reserve'
    ) THEN 'reserve_checked_in' ELSE q.event END AS notice_kind
    FROM tournament_qualification_outbox q JOIN tournaments t ON t.id=q.tournament_id
    WHERE (event_id IS NULL OR q.tournament_id=event_id) AND q.delivered_at IS NULL AND q.attempts<8 ORDER BY q.created_at,q.id LIMIT least(greatest(batch_size,1),200) FOR UPDATE OF q SKIP LOCKED LOOP
    BEGIN
      INSERT INTO notifications(user_id,type,title,body,data,action_url)
      VALUES(o.user_id,'system',CASE o.notice_kind WHEN 'qualified' THEN 'Tournament qualification confirmed' WHEN 'reserve' THEN 'Tournament reserve place'
        WHEN 'reserve_checked_in' THEN 'Reserve check-in received'
        WHEN 'promoted' THEN 'Promoted to the tournament' ELSE 'Tournament check-in confirmed' END,
        o.name||CASE WHEN o.notice_kind='reserve_checked_in' THEN ': you are on the reserve list. We will notify you if a place opens.'
          WHEN o.notice_kind IN ('qualified','reserve') THEN ': check in before the published deadline.' ELSE ': your place is confirmed.' END,
        jsonb_build_object('tournamentId',o.tournament_id,'qualificationVersion',o.version,'qualificationEvent',o.notice_kind,'tournamentName',o.name),'/tournaments/'||o.tournament_id)
      RETURNING id INTO notification;
      UPDATE tournament_qualification_outbox SET notification_id=notification,delivered_at=now(),attempts=attempts+1,error=NULL WHERE id=o.id;
      delivered=delivered+1;
    EXCEPTION WHEN OTHERS THEN UPDATE tournament_qualification_outbox SET attempts=attempts+1,error=left(SQLERRM,1000) WHERE id=o.id;
    END;
  END LOOP;
  RETURN delivered;
END $$;
