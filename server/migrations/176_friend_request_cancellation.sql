-- A stale invitation button must never perform the unconditional friendsDelete.
CREATE FUNCTION cancel_player_friend_request(p_owner uuid, p_peer uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $$
DECLARE removed_count integer;
BEGIN
  IF p_owner IS NULL OR p_peer IS NULL OR p_owner=p_peer THEN
    RAISE EXCEPTION 'Invalid friend request target';
  END IF;
  IF EXISTS(SELECT 1 FROM user_edge WHERE state=0 AND
    ((source_id=p_owner AND destination_id=p_peer) OR (source_id=p_peer AND destination_id=p_owner))) THEN
    RETURN jsonb_build_object('success',true,'alreadyFriends',true);
  END IF;

  -- Lock the edge tuples before the migration055 trigger takes the relationship
  -- lock, exactly as native friendship updates do. Taking the advisory lock first
  -- deadlocks with native acceptance between its tuple lock and BEFORE trigger.
  -- DELETE rechecks state after waiting for an updated tuple, so an invitation
  -- accepted concurrently is preserved. Native blocks remain untouched.
  -- Nakama3.21.1 keeps edge_count on users; decrement only the edges we remove.
  WITH removed AS (
    DELETE FROM user_edge WHERE state IN(1,2) AND
      ((source_id=p_owner AND destination_id=p_peer) OR (source_id=p_peer AND destination_id=p_owner))
    RETURNING source_id
  ), adjusted AS (
    UPDATE users u SET edge_count=u.edge_count-removed.n,update_time=now()
    FROM (SELECT source_id,count(*)::int n FROM removed GROUP BY source_id) removed
    WHERE u.id=removed.source_id RETURNING u.id
  ) SELECT count(*) INTO removed_count FROM adjusted;
  -- This VOLATILE function obtains a fresh snapshot after DELETE's tuple waits.
  -- Tell the caller to refresh friends when acceptance won the race.
  IF EXISTS(SELECT 1 FROM user_edge WHERE state=0 AND
    ((source_id=p_owner AND destination_id=p_peer) OR (source_id=p_peer AND destination_id=p_owner))) THEN
    RETURN jsonb_build_object('success',true,'alreadyFriends',true);
  END IF;
  RETURN jsonb_build_object('success',true,'alreadyFriends',false,'cancelled',removed_count>0);
END;
$$;
