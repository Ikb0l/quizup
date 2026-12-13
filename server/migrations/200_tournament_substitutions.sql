-- An advancement pass reconstructs feeder winners and losers. Record the
-- original assignment alongside each substitute so the decision survives
-- both maintenance and worker restarts. Reviewed replays clear obsolete slots.
ALTER TABLE tournament_matches
  ADD COLUMN replaced_player1_participant_id uuid,
  ADD COLUMN replaced_player2_participant_id uuid,
  ADD FOREIGN KEY (replaced_player1_participant_id,tournament_id)
    REFERENCES tournament_participants(id,tournament_id),
  ADD FOREIGN KEY (replaced_player2_participant_id,tournament_id)
    REFERENCES tournament_participants(id,tournament_id);

CREATE FUNCTION clear_superseded_tournament_substitution() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.player1_participant_id IS DISTINCT FROM OLD.player1_participant_id
     AND NEW.replaced_player1_participant_id IS NOT DISTINCT FROM OLD.replaced_player1_participant_id THEN
    NEW.replaced_player1_participant_id=NULL;
  END IF;
  IF NEW.player2_participant_id IS DISTINCT FROM OLD.player2_participant_id
     AND NEW.replaced_player2_participant_id IS NOT DISTINCT FROM OLD.replaced_player2_participant_id THEN
    NEW.replaced_player2_participant_id=NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clear_tournament_substitution BEFORE UPDATE OF player1_participant_id, player2_participant_id
  ON tournament_matches FOR EACH ROW EXECUTE FUNCTION clear_superseded_tournament_substitution();
