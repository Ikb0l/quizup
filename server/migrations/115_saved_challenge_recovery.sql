-- Durable state/history/reward obligations have no permanent transient-error
-- cutoff. Workers bound each run and back off up to one hour instead.
DROP INDEX saved_challenge_events_pending;
CREATE INDEX saved_challenge_events_pending ON saved_challenge_events(next_attempt_at,id) WHERE processed_at IS NULL;
ALTER TABLE saved_challenge_delivery_outbox ADD COLUMN processing_failures integer NOT NULL DEFAULT 0;

-- Reuse the complete installed source validator and accounting capture. A saved
-- attempt may complete across an epoch switch; only its own frozen epoch/release
-- is accepted here. Global/live capture retains its existing admission policy.
DO $$
DECLARE definition text;previous text:='SELECT * INTO c FROM progression_control WHERE singleton;';replacement text;
BEGIN
 definition:=pg_get_functiondef('capture_progression_sources(jsonb,jsonb)'::regprocedure);
 IF position(previous IN definition)=0 THEN RAISE EXCEPTION 'Unexpected progression source capture implementation';END IF;
 replacement:=$body$SELECT * INTO c FROM progression_control WHERE singleton;
 IF jsonb_array_length(p_sources)>1 THEN RAISE EXCEPTION 'INVALID_SAVED_CAPTURE';END IF;
 IF jsonb_array_length(p_sources)=1 THEN
  j:=p_sources->0;
  IF j->>'sourceKind'<>'match_completed' OR j#>>'{facts,mode}'<>'friend_challenge' OR j#>>'{facts,subtype}'<>'saved_challenge'
    OR NOT EXISTS(SELECT 1 FROM saved_challenge_attempts sca WHERE sca.challenge_id=(j#>>'{facts,challengeId}')::uuid AND sca.user_id=(j->>'userId')::uuid
      AND sca.status='completed' AND sca.progression_context->>'epochId'=j->>'epochId'
      AND sca.progression_context->>'rulesVersion'=j->>'rulesVersion' AND sca.progression_context->>'catalogueVersion'=j->>'catalogueVersion'
      AND sca.progression_eligible=COALESCE((j->>'eligible')::boolean,false)
      AND floor(extract(epoch FROM sca.completed_at)*1000)=(j->>'completedAtMs')::bigint
      AND j->>'logicalSourceId'='saved-challenge:'||sca.challenge_id::text||':attempt:'||sca.user_id::text
      AND j->>'matchId'='saved-challenge:'||sca.challenge_id::text) THEN RAISE EXCEPTION 'INVALID_SAVED_CAPTURE';END IF;
  c.epoch_id:=j->>'epochId';
  SELECT (sca.progression_context->>'startsAt')::timestamptz INTO c.starts_at FROM saved_challenge_attempts sca
    WHERE sca.challenge_id=(j#>>'{facts,challengeId}')::uuid AND sca.user_id=(j->>'userId')::uuid;
 END IF;$body$;
 definition:=replace(definition,'capture_progression_sources(', 'capture_saved_challenge_progression_sources(');
 EXECUTE replace(definition,previous,replacement);
END $$;

-- One completed comparison contributes one analytics match, with an explicit
-- saved mode and unchanged rating fields. Partial/expired attempts never do.
CREATE FUNCTION persist_saved_challenge_analytics(p_challenge uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c saved_challenges%ROWTYPE;a saved_challenge_attempts%ROWTYPE;b saved_challenge_attempts%ROWTYPE;
BEGIN
 SELECT * INTO c FROM saved_challenges WHERE id=p_challenge;
 SELECT * INTO a FROM saved_challenge_attempts WHERE challenge_id=c.id AND user_id=c.creator_id;
 SELECT * INTO b FROM saved_challenge_attempts WHERE challenge_id=c.id AND user_id=c.recipient_id;
 IF c.status<>'completed' OR a.status<>'completed' OR b.status<>'completed' THEN RETURN;END IF;
 WITH receipt AS(INSERT INTO match_history_receipts(match_id) VALUES('saved-challenge:'||c.id::text) ON CONFLICT DO NOTHING RETURNING match_id)
 INSERT INTO match_history(match_id,category,player1_id,player2_id,player1_score,player2_score,winner_id,
  player1_mmr_before,player2_mmr_before,player1_mmr_after,player2_mmr_after,questions_data,duration_seconds,completed_at,game_mode)
 SELECT receipt.match_id,c.category_id,c.creator_id,c.recipient_id,a.score,b.score,
  CASE WHEN a.score=b.score THEN NULL WHEN a.score>b.score THEN c.creator_id ELSE c.recipient_id END,
  0,0,0,0,COALESCE((SELECT jsonb_agg(jsonb_build_object('questionId',q.snapshot->>'id','questionText',q.snapshot->>'questionText',
   'correctIndex',q.snapshot->'correctIndex','player1Answer',aa->'answerIndex','player1TimeMs',aa->'timeMs',
   'player2Answer',ba->'answerIndex','player2TimeMs',ba->'timeMs') ORDER BY q.question_number)
   FROM saved_challenge_questions q LEFT JOIN LATERAL(SELECT value aa FROM jsonb_array_elements(a.answers) WHERE (value->>'questionIndex')::int=q.question_number-1) ar ON true
   LEFT JOIN LATERAL(SELECT value ba FROM jsonb_array_elements(b.answers) WHERE (value->>'questionIndex')::int=q.question_number-1) br ON true WHERE q.challenge_id=c.id),'[]'::jsonb),
  greatest(0,floor(extract(epoch FROM(a.completed_at-a.started_at))+extract(epoch FROM(b.completed_at-b.started_at))))::int,c.completed_at,'saved_challenge'
 FROM receipt;
END $$;

DO $$ DECLARE definition text;BEGIN
 definition:=pg_get_functiondef('finish_saved_challenge_event(uuid,uuid,jsonb,jsonb)'::regprocedure);
 IF position('capture_progression_sources(p_archives,p_sources)' IN definition)=0 THEN RAISE EXCEPTION 'Unexpected saved event capture implementation';END IF;
 definition:=replace(definition,'capture_progression_sources(p_archives,p_sources)','capture_saved_challenge_progression_sources(p_archives,p_sources)');
 definition:=replace(definition,'ELSIF e.event_type=''completed'' THEN','ELSIF e.event_type=''completed'' THEN'||chr(10)||'  PERFORM persist_saved_challenge_analytics(c.id);');
 EXECUTE definition;
END $$;
