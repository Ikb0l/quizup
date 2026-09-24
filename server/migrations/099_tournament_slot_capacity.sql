-- A replaced forfeited/disqualified participant remains as history, while the
-- new bot occupies that person's live bracket slot. Count current entrants
-- rather than every historical participant row for the capacity guard.
CREATE OR REPLACE FUNCTION sync_tournament_registered_count() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE old_event uuid; new_event uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    new_event=NEW.tournament_id;
  ELSIF TG_OP = 'DELETE' THEN
    old_event=OLD.tournament_id;
  ELSE
    old_event=OLD.tournament_id;
    new_event=NEW.tournament_id;
  END IF;

  IF old_event IS NOT NULL AND old_event IS DISTINCT FROM new_event THEN
    UPDATE tournaments t SET registered_count=(
      SELECT COUNT(*)::integer FROM tournament_participants p
      WHERE p.tournament_id=old_event
        AND p.status IN ('registered','checked_in','active','eliminated','winner')
    ) WHERE t.id=old_event;
  END IF;
  IF new_event IS NOT NULL THEN
    UPDATE tournaments t SET registered_count=(
      SELECT COUNT(*)::integer FROM tournament_participants p
      WHERE p.tournament_id=new_event
        AND p.status IN ('registered','checked_in','active','eliminated','winner')
    ) WHERE t.id=new_event;
  END IF;

  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sync_tournament_registered_count ON tournament_participants;
CREATE TRIGGER trg_sync_tournament_registered_count
AFTER INSERT OR DELETE OR UPDATE OF tournament_id,status ON tournament_participants
FOR EACH ROW EXECUTE FUNCTION sync_tournament_registered_count();

UPDATE tournaments t SET registered_count=(
  SELECT COUNT(*)::integer FROM tournament_participants p
  WHERE p.tournament_id=t.id
    AND p.status IN ('registered','checked_in','active','eliminated','winner')
) WHERE registered_count IS DISTINCT FROM (
  SELECT COUNT(*)::integer FROM tournament_participants p
  WHERE p.tournament_id=t.id
    AND p.status IN ('registered','checked_in','active','eliminated','winner')
);
