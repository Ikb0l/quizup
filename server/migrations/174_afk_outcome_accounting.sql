-- AFK is an abandonment outcome, with the same accounting as a forfeit.
-- Preserve its original reason in durable facts, history and conduct evidence.
DO $$
DECLARE definition text; previous text;
BEGIN
 definition=pg_get_functiondef('capture_progression_sources(jsonb,jsonb)'::regprocedure);
 previous='''surrender'',''forfeit'',''disconnect''';
 IF position(previous IN definition)=0 THEN RAISE EXCEPTION 'Unexpected progression capture abandonment validator'; END IF;
 EXECUTE replace(definition,previous,'''surrender'',''forfeit'',''afk'',''disconnect''');

 definition=pg_get_functiondef('apply_progression_source(uuid)'::regprocedure);
 previous='f->>''reason'' IN (''surrender'',''forfeit'',''disconnect'')';
 IF position(previous IN definition)=0 THEN RAISE EXCEPTION 'Unexpected progression abandonment eligibility'; END IF;
 EXECUTE replace(definition,previous,'f->>''reason'' IN (''surrender'',''forfeit'',''afk'',''disconnect'')');

 definition=pg_get_functiondef('season_apply_source(uuid,integer,boolean)'::regprocedure);
 previous='src.facts->>''reason'' IN(''completed'',''tiebreak_required'',''forfeit'',''surrender'')';
 IF position(previous IN definition)=0 THEN RAISE EXCEPTION 'Unexpected season abandonment eligibility'; END IF;
 EXECUTE replace(definition,previous,'src.facts->>''reason'' IN(''completed'',''tiebreak_required'',''forfeit'',''surrender'',''afk'')');

 -- Older accepted AFK facts incorrectly said the ordinary receipt was optional.
 -- Require it without rewriting immutable facts or already-published ledgers.
 definition=pg_get_functiondef('season_verify_ordinary_receipts(uuid)'::regprocedure);
 previous='IF coalesce((src.facts->>''ordinaryReceiptRequired'')::boolean,true)=false THEN RETURN true;END IF;';
 IF position(previous IN definition)=0 THEN RAISE EXCEPTION 'Unexpected season ordinary receipt guard'; END IF;
 EXECUTE replace(definition,previous,'IF coalesce((src.facts->>''ordinaryReceiptRequired'')::boolean,true)=false
  AND NOT (src.facts->>''reason''=''afk'' AND NOT coalesce((src.facts->>''ratingSuppressed'')::boolean,false)) THEN RETURN true;END IF;');
END $$;
