-- The result and its required progression commit together. A generation counter
-- prevents a running pass from acknowledging another match's later completion.
CREATE TABLE tournament_progression_work (
 tournament_id uuid PRIMARY KEY REFERENCES tournaments(id) ON DELETE CASCADE,
 requested_revision bigint NOT NULL DEFAULT 1,
 completed_revision bigint NOT NULL DEFAULT 0,
 requested_at timestamptz NOT NULL DEFAULT now(),
 pending_since timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 attempts integer NOT NULL DEFAULT 0,
 available_at timestamptz NOT NULL DEFAULT now(),
 last_error text,
 CHECK(completed_revision <= requested_revision)
);
CREATE INDEX tournament_progression_pending ON tournament_progression_work(available_at,pending_since)
 WHERE requested_revision > completed_revision;

CREATE FUNCTION request_tournament_progression(event_id uuid) RETURNS void LANGUAGE sql AS $$
 INSERT INTO tournament_progression_work(tournament_id)
 SELECT event_id WHERE EXISTS(SELECT 1 FROM tournament_operations WHERE tournament_id=event_id AND enabled)
 ON CONFLICT(tournament_id) DO UPDATE SET
 requested_revision=tournament_progression_work.requested_revision+1,
 requested_at=now(),
 pending_since=CASE WHEN tournament_progression_work.requested_revision=tournament_progression_work.completed_revision
   THEN now() ELSE tournament_progression_work.pending_since END,
 available_at=LEAST(tournament_progression_work.available_at,now())
$$;
CREATE FUNCTION queue_tournament_match_progression() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status IN('completed','forfeit','bye') AND (TG_OP='INSERT' OR
   (NEW.status,NEW.winner_participant_id,NEW.player1_participant_id,NEW.player2_participant_id)
   IS DISTINCT FROM (OLD.status,OLD.winner_participant_id,OLD.player1_participant_id,OLD.player2_participant_id)) THEN
   PERFORM request_tournament_progression(NEW.tournament_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_match_progression_work AFTER INSERT OR UPDATE ON tournament_matches
 FOR EACH ROW EXECUTE FUNCTION queue_tournament_match_progression();
CREATE FUNCTION queue_tournament_event_progression() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='in_progress' AND OLD.status IS DISTINCT FROM NEW.status THEN
   PERFORM request_tournament_progression(NEW.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER tournament_event_progression_work AFTER UPDATE OF status ON tournaments
 FOR EACH ROW EXECUTE FUNCTION queue_tournament_event_progression();
SELECT request_tournament_progression(t.id) FROM tournaments t
 JOIN tournament_operations o ON o.tournament_id=t.id AND o.enabled
 WHERE t.status IN('in_progress','paused');

ALTER TABLE tournament_operations_heartbeat ADD COLUMN last_success_at timestamptz,
 ADD COLUMN last_error_at timestamptz, ADD COLUMN last_error text;
CREATE FUNCTION tournament_operations_worker_health(event_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object(
 'state',CASE WHEN h.last_error_at IS NOT NULL AND (h.last_success_at IS NULL OR h.last_error_at>h.last_success_at) THEN 'failed'
   WHEN h.last_success_at IS NULL THEN 'starting'
   WHEN h.last_success_at<now()-interval '60 seconds' THEN 'delayed'
   WHEN w.requested_revision>w.completed_revision AND t.status='in_progress' AND w.pending_since<now()-interval '60 seconds' THEN 'delayed'
   ELSE 'healthy' END,
 'lastSuccessAt',h.last_success_at,'lastErrorAt',h.last_error_at,'lastError',h.last_error,
 'pendingProgression',coalesce(w.requested_revision>w.completed_revision,false),
 'pendingSince',CASE WHEN w.requested_revision>w.completed_revision THEN w.pending_since END,
 'progressionError',w.last_error,'attempts',coalesce(w.attempts,0))
 FROM tournament_operations_heartbeat h CROSS JOIN tournaments t
 LEFT JOIN tournament_progression_work w ON w.tournament_id=t.id
 WHERE h.id AND t.id=event_id
$$;
