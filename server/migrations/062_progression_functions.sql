-- Every award is a single database transaction. Runtime never splits accounting writes.
CREATE OR REPLACE FUNCTION progression_level(p_xp bigint,p_thresholds jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE l integer:=1;n integer:=jsonb_array_length(p_thresholds);start_xp bigint:=0;next_xp bigint;
BEGIN
 IF p_xp<0 OR p_xp>9007199254740991 THEN RAISE EXCEPTION 'INVALID_XP'; END IF;
 WHILE l<n AND p_xp >= (p_thresholds->>l)::bigint LOOP l:=l+1; END LOOP;
 start_xp:=(p_thresholds->>(l-1))::bigint;
 IF l<n THEN next_xp:=(p_thresholds->>l)::bigint; END IF;
 RETURN jsonb_build_object('xp',p_xp,'level',l,'levelStartXp',start_xp,'nextLevelXp',next_xp,'xpIntoLevel',p_xp-start_xp,'xpRemaining',COALESCE(next_xp-p_xp,0),'maxLevel',n);
END $$;
CREATE OR REPLACE FUNCTION progression_source_receipt(s progression_sources) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT COALESCE(s.receipt,jsonb_build_object('schemaVersion',1,'sourceId',s.id,'matchId',s.match_id,'status',s.status,'reason',CASE WHEN s.status='review_required' THEN 'review_required' ELSE NULL END,'rulesVersion',s.rules_version,'catalogueVersion',s.catalogue_version,'revision',0,'completedAt',to_timestamp(s.completed_at_ms/1000.0)))
 ||jsonb_build_object('correctionSourceId',s.correction_source_id,'acknowledged',s.acknowledged_at IS NOT NULL)
$$;
CREATE OR REPLACE FUNCTION capture_progression_sources(p_archives jsonb,p_sources jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE j jsonb;q jsonb;u uuid;a progression_accounts%ROWTYPE;s progression_sources%ROWTYPE;c progression_control%ROWTYPE;out_json jsonb:='[]';eligible boolean;src_hash text;conflicting_users uuid[]:='{}';
BEGIN
 IF jsonb_typeof(p_archives)<>'array' OR jsonb_array_length(p_archives)>128 OR jsonb_typeof(p_sources)<>'array' OR jsonb_array_length(p_sources)>128 THEN RAISE EXCEPTION 'INVALID_CAPTURE'; END IF;
 SELECT * INTO c FROM progression_control WHERE singleton;
 -- Lock every participant in a fixed order before inserting sources or archives.
 FOR j IN SELECT value FROM jsonb_array_elements(p_sources) ORDER BY value->>'userId',value->>'logicalSourceId' LOOP
  IF NOT j ?& ARRAY['userId','logicalSourceId','sourceKind','epochId','rulesVersion','catalogueVersion','completedAtMs','sourceHash','facts'] OR jsonb_typeof(j->'facts') IS DISTINCT FROM 'object' OR octet_length((j->'facts')::text)>1048576 OR j->>'sourceKind' NOT IN ('match_completed','tournament_completed') OR length(COALESCE(j->>'logicalSourceId','')) NOT BETWEEN 1 AND 200 OR length(COALESCE(j->>'sourceHash','')) NOT BETWEEN 8 AND 200 THEN RAISE EXCEPTION 'INVALID_SOURCE'; END IF;
  u:=(j->>'userId')::uuid;
  IF j->>'epochId' IS DISTINCT FROM c.epoch_id OR NOT EXISTS(SELECT 1 FROM progression_releases r WHERE r.rules_version=j->>'rulesVersion' AND r.catalogue_version=j->>'catalogueVersion' AND r.evaluator_version='xp-v1') THEN RAISE EXCEPTION 'UNSUPPORTED_RELEASE'; END IF;
  IF jsonb_typeof(j->'completedAtMs')<>'number' OR (j->>'completedAtMs') !~ '^[0-9]+$' OR (j->>'completedAtMs')::bigint>extract(epoch FROM clock_timestamp())*1000+300000 OR (j->>'completedAtMs')::bigint<0 THEN RAISE EXCEPTION 'INVALID_COMPLETION_TIME'; END IF;
  IF NOT (j->'facts') ?& ARRAY['mode','reason','plannedQuestions','questions'] OR jsonb_typeof(j#>'{facts,plannedQuestions}') IS DISTINCT FROM 'number' OR (j#>>'{facts,plannedQuestions}') !~ '^[0-9]+$' OR (j#>>'{facts,plannedQuestions}')::integer NOT BETWEEN 0 AND 1000 OR jsonb_typeof(j#>'{facts,questions}')<>'array' OR jsonb_array_length(j#>'{facts,questions}')>(j#>>'{facts,plannedQuestions}')::integer THEN RAISE EXCEPTION 'INVALID_QUESTIONS'; END IF;
  IF COALESCE(j#>>'{facts,mode}','') NOT IN ('ranked','practice','challenge','friend_challenge','bot','tournament') OR COALESCE(j#>>'{facts,reason}','') NOT IN ('completed','normal','questions_complete','surrender','forfeit','disconnect','both_disconnected','all_disconnected','terminated','waiting_timeout','insufficient_questions','cancelled','cancelled_practice','bye','auto_advance','no_show','interrupted','tournament_completed') THEN RAISE EXCEPTION 'INVALID_ELIGIBILITY'; END IF;
  IF j->>'sourceKind'='match_completed' AND (jsonb_typeof(j#>'{facts,opponentIsBot}') IS DISTINCT FROM 'boolean' OR jsonb_typeof(j#>'{facts,opponentAnswered}') IS DISTINCT FROM 'number' OR (j#>>'{facts,opponentAnswered}') !~ '^[0-9]+$' OR (j#>>'{facts,opponentAnswered}')::int>(j#>>'{facts,plannedQuestions}')::int) THEN RAISE EXCEPTION 'INVALID_OPPONENT_FACT'; END IF;
  FOR q IN SELECT value FROM jsonb_array_elements(j#>'{facts,questions}') LOOP
   IF NOT q ?& ARRAY['itemId','questionId','topicId','correct','accepted','index'] OR jsonb_typeof(q->'accepted') IS DISTINCT FROM 'boolean' OR jsonb_typeof(q->'correct') IS DISTINCT FROM 'boolean' OR (q->>'correct')::boolean AND NOT (q->>'accepted')::boolean OR length(COALESCE(q->>'itemId','')) NOT BETWEEN 1 AND 128 OR length(COALESCE(q->>'questionId','')) NOT BETWEEN 1 AND 128 OR (q->>'index') !~ '^[0-9]+$' OR (q->>'index')::integer >=(j#>>'{facts,plannedQuestions}')::integer THEN RAISE EXCEPTION 'INVALID_QUESTION_FACT'; END IF;
   IF q->>'topicId' IS NULL OR NOT EXISTS(SELECT 1 FROM progression_topic_identity WHERE id=(q->>'topicId')::uuid) THEN RAISE EXCEPTION 'UNRESOLVED_TOPIC'; END IF;
  END LOOP;
  IF (SELECT count(*) FROM jsonb_array_elements(j#>'{facts,questions}'))<>(SELECT count(DISTINCT value->>'index') FROM jsonb_array_elements(j#>'{facts,questions}')) THEN RAISE EXCEPTION 'DUPLICATE_QUESTION_INDEX'; END IF;
  INSERT INTO progression_accounts(epoch_id,user_id,enrolled) VALUES(c.epoch_id,u,COALESCE((j->>'eligible')::boolean,true)) ON CONFLICT(epoch_id,user_id) DO UPDATE SET enrolled=progression_accounts.enrolled OR EXCLUDED.enrolled;
  SELECT * INTO a FROM progression_accounts WHERE epoch_id=c.epoch_id AND user_id=u FOR UPDATE;
  SELECT * INTO s FROM progression_sources WHERE epoch_id=c.epoch_id AND user_id=u AND source_kind=j->>'sourceKind' AND logical_source_id=j->>'logicalSourceId';
  IF FOUND AND (s.source_hash<>j->>'sourceHash' OR s.facts<>j->'facts' OR s.completed_at_ms<>(j->>'completedAtMs')::bigint OR s.rules_version<>j->>'rulesVersion' OR s.catalogue_version<>j->>'catalogueVersion') THEN conflicting_users:=array_append(conflicting_users,u); END IF;
 END LOOP;
 INSERT INTO player_match_archive(user_id,match_id,completed_at_ms,category,mode,result,summary,review)
 SELECT "userId","matchId","completedAt",category,mode,result,summary,review FROM jsonb_to_recordset(p_archives) AS r("userId" uuid,"matchId" text,"completedAt" bigint,category text,mode text,result text,summary jsonb,review jsonb)
 WHERE "userId"<>ALL(conflicting_users)
 ON CONFLICT(user_id,match_id) DO UPDATE SET completed_at_ms=EXCLUDED.completed_at_ms,category=EXCLUDED.category,mode=EXCLUDED.mode,result=EXCLUDED.result,summary=EXCLUDED.summary,review=EXCLUDED.review
 WHERE player_match_archive.review IS NULL OR player_match_archive.review->>'progressionProvisional'='true';
 FOR j IN SELECT value FROM jsonb_array_elements(p_sources) ORDER BY value->>'userId',value->>'logicalSourceId' LOOP
  u:=(j->>'userId')::uuid;
  SELECT * INTO s FROM progression_sources WHERE epoch_id=c.epoch_id AND user_id=u AND source_kind=j->>'sourceKind' AND logical_source_id=j->>'logicalSourceId';
  IF FOUND THEN
   IF s.source_hash<>j->>'sourceHash' OR s.facts<>j->'facts' OR s.completed_at_ms<>(j->>'completedAtMs')::bigint OR s.rules_version<>j->>'rulesVersion' OR s.catalogue_version<>j->>'catalogueVersion' THEN
    UPDATE progression_sources SET status=CASE WHEN status='pending' THEN 'review_required' ELSE status END,last_error='source_hash_conflict' WHERE id=s.id;
    INSERT INTO progression_admin_audit(user_id,operation,request_id,reason,data) VALUES(u,'source_hash_conflict',s.id::text,'Immutable source conflict',jsonb_build_object('sourceId',s.id));
   END IF;
   out_json:=out_json||jsonb_build_array(jsonb_build_object('sourceId',s.id,'userId',u)); CONTINUE;
  END IF;
  UPDATE progression_accounts SET capture_sequence=capture_sequence+1 WHERE epoch_id=c.epoch_id AND user_id=u RETURNING * INTO a;
  eligible:=COALESCE((j->>'eligible')::boolean,true) AND (c.starts_at IS NULL OR (j->>'completedAtMs')::bigint>=extract(epoch FROM c.starts_at)*1000);
  INSERT INTO progression_sources(epoch_id,user_id,sequence,source_kind,logical_source_id,match_id,rules_version,catalogue_version,completed_at_ms,reward_day,source_hash,facts,eligible,status,last_error)
  VALUES(c.epoch_id,u,a.capture_sequence,j->>'sourceKind',j->>'logicalSourceId',NULLIF(j->>'matchId',''),j->>'rulesVersion',j->>'catalogueVersion',(j->>'completedAtMs')::bigint,(to_timestamp((j->>'completedAtMs')::bigint/1000.0) AT TIME ZONE 'UTC')::date,j->>'sourceHash',j->'facts',eligible,'pending',CASE WHEN NOT eligible THEN 'not_enrolled' ELSE NULL END) RETURNING * INTO s;
  out_json:=out_json||jsonb_build_array(jsonb_build_object('sourceId',s.id,'userId',u));
 END LOOP;
 RETURN out_json;
END $$;

-- Derive all counters from retained accepted evidence when correcting history.
CREATE OR REPLACE FUNCTION progression_rebuild_counters(p_epoch text,p_user uuid,p_exclude uuid DEFAULT NULL,p_persist boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE c jsonb;r record;days bigint;fixed bigint;breadth bigint;debut bigint;champion bigint;
BEGIN
 SELECT jsonb_build_object('first_completion',COALESCE(sum((evidence->>'achievementMatch')::boolean::int),0),'completed_sessions',COALESCE(sum((evidence->>'achievementMatch')::boolean::int),0),'correct_answers',COALESCE(sum((evidence->>'freshCorrect')::bigint),0),'human_wins',COALESCE(sum((evidence->>'humanWin')::boolean::int),0),'perfect_match',COALESCE(sum((evidence->>'perfect')::boolean::int),0),'tournament_debut',COALESCE(sum((evidence->>'tournamentDebut')::boolean::int),0),'tournament_champion',COALESCE(sum((evidence->>'tournamentChampion')::boolean::int),0)) INTO c
 FROM progression_sources WHERE epoch_id=p_epoch AND user_id=p_user AND status='applied' AND NOT invalidated AND (p_exclude IS NULL OR id<>p_exclude);
 SELECT count(*) INTO days FROM (SELECT reward_day FROM progression_sources WHERE epoch_id=p_epoch AND user_id=p_user AND status='applied' AND NOT invalidated AND (p_exclude IS NULL OR id<>p_exclude) AND evidence->>'engaged'='true' GROUP BY reward_day HAVING sum((evidence->>'freshAttempts')::bigint)>=5 AND sum((evidence->>'freshCorrect')::bigint)>=1) d;
 WITH decisions AS (SELECT (q->>'itemId') item_id,(q->>'correct')::boolean correct,s.completed_at_ms FROM progression_sources s CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s.evidence->'items','[]')) q WHERE s.epoch_id=p_epoch AND s.user_id=p_user AND s.status='applied' AND NOT s.invalidated AND (p_exclude IS NULL OR s.id<>p_exclude)), wrong AS (SELECT item_id,min(completed_at_ms) ms FROM decisions WHERE NOT correct GROUP BY item_id)
 SELECT count(DISTINCT d.item_id) INTO fixed FROM decisions d JOIN wrong w USING(item_id) WHERE d.correct AND d.completed_at_ms>=w.ms+86400000;
 SELECT count(*) INTO breadth FROM progression_topics t JOIN progression_topic_identity i ON i.id=t.topic_id WHERE t.epoch_id=p_epoch AND t.user_id=p_user AND t.xp-COALESCE((SELECT sum(l.granted) FROM progression_ledger l WHERE source_id=p_exclude AND scope='topic' AND topic_id=t.topic_id),0)>=660;
 SELECT count(*),count(*) FILTER(WHERE COALESCE((event.facts->>'tournamentChampion')::boolean,false) AND NOT COALESCE((event.facts->>'tournamentBotInfluenced')::boolean,true)) INTO debut,champion
 FROM progression_sources event WHERE event.epoch_id=p_epoch AND event.user_id=p_user AND event.source_kind='tournament_completed' AND event.status='applied' AND NOT event.invalidated AND (p_exclude IS NULL OR event.id<>p_exclude) AND event.facts->>'tournamentEligible'='true' AND COALESCE((event.facts->>'tournamentHumanParticipants')::int,0)>=8
 AND (SELECT count(*) FROM progression_sources game WHERE game.epoch_id=p_epoch AND game.user_id=p_user AND game.source_kind='match_completed' AND game.status='applied' AND NOT game.invalidated AND (p_exclude IS NULL OR game.id<>p_exclude) AND game.facts->>'tournamentId'=event.facts->>'tournamentId' AND game.facts->>'opponentIsBot'='false' AND game.evidence->>'achievementMatch'='true')>=2;
 c:=c||jsonb_build_object('learning_days',days,'corrected_items',fixed,'topic_breadth',breadth,'tournament_debut',debut,'tournament_champion',champion);
 IF p_persist THEN UPDATE progression_accounts SET counters=c WHERE epoch_id=p_epoch AND user_id=p_user; END IF;
 RETURN c;
END $$;

CREATE OR REPLACE FUNCTION progression_sync_unlocks(p_epoch text,p_user uuid,p_source uuid,p_catalogue jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE a progression_accounts%ROWTYPE;d jsonb;m jsonb;r jsonb;topic record;rid text;instance text;grantkey text;good boolean;existed boolean;unlocks jsonb:='[]';newly boolean;
BEGIN
 SELECT * INTO a FROM progression_accounts WHERE epoch_id=p_epoch AND user_id=p_user;
 FOR d IN SELECT value FROM jsonb_array_elements(p_catalogue->'achievements') LOOP
  good:=COALESCE((a.counters->>(d->>'family'))::bigint,0)>=(d->>'threshold')::bigint;
  SELECT valid INTO existed FROM progression_achievements WHERE epoch_id=p_epoch AND user_id=p_user AND achievement_id=d->>'id';
  IF good THEN
   INSERT INTO progression_achievements(epoch_id,user_id,achievement_id,source_id,catalogue_version,valid) VALUES(p_epoch,p_user,d->>'id',p_source,p_catalogue->>'version',true)
   ON CONFLICT(epoch_id,user_id,achievement_id) DO UPDATE SET valid=true,source_id=CASE WHEN NOT progression_achievements.valid THEN EXCLUDED.source_id ELSE progression_achievements.source_id END;
   IF NOT COALESCE(existed,false) THEN unlocks:=unlocks||jsonb_build_array(jsonb_build_object('kind','achievement','id',d->>'id')); END IF;
  ELSE UPDATE progression_achievements SET valid=false WHERE epoch_id=p_epoch AND user_id=p_user AND achievement_id=d->>'id'; END IF;
  FOR rid IN SELECT jsonb_array_elements_text(d->'rewardIds') LOOP
   SELECT value INTO r FROM jsonb_array_elements(p_catalogue->'rewards') WHERE value->>'id'=rid;
   grantkey:='achievement:'||(d->>'id');
   SELECT EXISTS(SELECT 1 FROM progression_entitlement_grants WHERE epoch_id=p_epoch AND user_id=p_user AND instance_id=rid AND valid) INTO existed;
   IF good AND (NOT COALESCE((r->>'retired')::boolean,false) OR existed) THEN
    INSERT INTO progression_entitlement_grants(epoch_id,user_id,instance_id,definition_id,grant_key,source_id) VALUES(p_epoch,p_user,rid,rid,grantkey,p_source) ON CONFLICT(epoch_id,user_id,instance_id,grant_key) DO UPDATE SET valid=true;
    IF NOT existed THEN unlocks:=unlocks||jsonb_build_array(jsonb_build_object('kind',r->>'kind','id',rid)); END IF;
   ELSE UPDATE progression_entitlement_grants SET valid=false WHERE epoch_id=p_epoch AND user_id=p_user AND instance_id=rid AND grant_key=grantkey; END IF;
  END LOOP;
 END LOOP;
 FOR m IN SELECT value FROM jsonb_array_elements(p_catalogue->'milestones') LOOP
  FOR topic IN SELECT NULL::uuid id,a.xp xp WHERE m->>'scope'='overall' UNION ALL SELECT topic_id,xp FROM progression_topics WHERE epoch_id=p_epoch AND user_id=p_user AND m->>'scope'='topic' LOOP
   good:=((progression_level(topic.xp,CASE WHEN topic.id IS NULL THEN p_catalogue->'overallThresholds' ELSE p_catalogue->'topicThresholds' END))->>'level')::integer>=(m->>'level')::integer;
   FOR rid IN SELECT jsonb_array_elements_text(m->'rewardIds') LOOP
    instance:=rid||CASE WHEN topic.id IS NULL THEN '' ELSE ':'||topic.id::text END;
    grantkey:=(m->>'scope')||':'||COALESCE(topic.id::text,'global')||':'||(m->>'level');
    SELECT value INTO r FROM jsonb_array_elements(p_catalogue->'rewards') WHERE value->>'id'=rid;
    SELECT EXISTS(SELECT 1 FROM progression_entitlement_grants WHERE epoch_id=p_epoch AND user_id=p_user AND instance_id=instance AND valid) INTO existed;
    IF good AND (NOT COALESCE((r->>'retired')::boolean,false) OR existed) THEN
     INSERT INTO progression_entitlement_grants(epoch_id,user_id,instance_id,definition_id,topic_id,grant_key,source_id) VALUES(p_epoch,p_user,instance,rid,topic.id,grantkey,p_source) ON CONFLICT(epoch_id,user_id,instance_id,grant_key) DO UPDATE SET valid=true;
     IF NOT existed THEN unlocks:=unlocks||jsonb_build_array(jsonb_build_object('kind',r->>'kind','id',instance)); END IF;
    ELSE UPDATE progression_entitlement_grants SET valid=false WHERE epoch_id=p_epoch AND user_id=p_user AND instance_id=instance AND grant_key=grantkey; END IF;
   END LOOP;
  END LOOP;
 END LOOP;
 -- Invalidated evidence cannot leave an unowned identity equipped.
 FOR rid IN SELECT unnest(ARRAY['titleId','frameId','coverId']) LOOP
  IF a.selections->>rid IS NOT NULL AND NOT EXISTS(SELECT 1 FROM progression_entitlement_grants WHERE epoch_id=p_epoch AND user_id=p_user AND instance_id=a.selections->>rid AND valid) THEN a.selections:=jsonb_set(a.selections,ARRAY[rid],'null'); END IF;
 END LOOP;
 a.selections:=jsonb_set(a.selections,'{showcaseIds}',COALESCE((SELECT jsonb_agg(x.value ORDER BY x.ord) FROM jsonb_array_elements_text(a.selections->'showcaseIds') WITH ORDINALITY x(value,ord) WHERE EXISTS(SELECT 1 FROM progression_achievements WHERE epoch_id=p_epoch AND user_id=p_user AND achievement_id=x.value AND valid)),'[]'));
 UPDATE progression_accounts SET selections=a.selections WHERE epoch_id=p_epoch AND user_id=p_user;
 RETURN unlocks;
END $$;

CREATE OR REPLACE FUNCTION apply_progression_source(p_source uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE s progression_sources%ROWTYPE;a progression_accounts%ROWTYPE;d progression_daily%ROWTYPE;it progression_user_items%ROWTYPE;c progression_control%ROWTYPE;
 cat jsonb;rules jsonb;f jsonb;q jsonb;seen jsonb:='{}';items jsonb:='[]';components jsonb:='[]';unlocks jsonb;topics jsonb;limitations jsonb:='[]';counters jsonb;
 n integer;accepted integer:=0;fresh integer:=0;correct_count integer:=0;fixed_count integer:=0;line_no integer:=0;encounters integer:=0;human_games integer:=0;
 is_natural boolean;question_eligible boolean;secondary boolean;engaged boolean;achievement_match boolean;qualified_win boolean:=false;human_win boolean:=false;perfect boolean:=false;day_new boolean:=false;t_debut boolean:=false;t_champion boolean:=false;
 multiplier numeric;requested bigint;granted bigint;question_requested bigint:=0;question_granted bigint:=0;total_delta bigint:=0;secondary_delta bigint:=0;remaining bigint;secondary_remaining bigint;xp_before bigint;term_reason text;term_status text:='applied';lvl_before jsonb;lvl_after jsonb;receipt jsonb;key text;is_new boolean;
BEGIN
 SELECT * INTO s FROM progression_sources WHERE id=p_source;
 IF NOT FOUND THEN RAISE EXCEPTION 'RECEIPT_UNAVAILABLE'; END IF;
 SELECT * INTO a FROM progression_accounts WHERE epoch_id=s.epoch_id AND user_id=s.user_id FOR UPDATE;
 SELECT * INTO s FROM progression_sources WHERE id=p_source FOR UPDATE;
 IF s.status IN ('applied','ineligible') THEN RETURN progression_source_receipt(s); END IF;
 IF s.status='review_required' THEN RETURN progression_source_receipt(s); END IF;
 IF EXISTS(SELECT 1 FROM progression_sources WHERE epoch_id=s.epoch_id AND user_id=s.user_id AND sequence<s.sequence AND status IN ('pending','review_required')) THEN RETURN progression_source_receipt(s)||jsonb_build_object('reason','earlier_source_pending'); END IF;
 SELECT * INTO c FROM progression_control WHERE singleton;
 IF NOT c.apply_enabled THEN RETURN progression_source_receipt(s)||jsonb_build_object('reason','application_paused'); END IF;
 IF a.status='held' OR EXISTS(SELECT 1 FROM users WHERE id=s.user_id AND disable_time>'1970-01-02 00:00:00 UTC') OR EXISTS(SELECT 1 FROM user_bans WHERE user_id=s.user_id AND is_active AND (is_permanent OR expires_at>now())) THEN
  UPDATE progression_sources SET status='review_required',last_error='account_held' WHERE id=s.id RETURNING * INTO s; RETURN progression_source_receipt(s);
 END IF;
 SELECT catalogue INTO cat FROM progression_releases WHERE rules_version=s.rules_version AND catalogue_version=s.catalogue_version AND evaluator_version='xp-v1';
 IF cat IS NULL THEN UPDATE progression_sources SET status='review_required',last_error='unsupported_evaluator' WHERE id=s.id RETURNING * INTO s; RETURN progression_source_receipt(s); END IF;
 rules:=cat->'rules';f:=s.facts;n:=(f->>'plannedQuestions')::integer;xp_before:=a.xp;
 lvl_before:=progression_level(a.xp,cat->'overallThresholds');
 INSERT INTO progression_daily(epoch_id,user_id,reward_day) VALUES(s.epoch_id,s.user_id,s.reward_day) ON CONFLICT DO NOTHING;
 SELECT * INTO d FROM progression_daily WHERE epoch_id=s.epoch_id AND user_id=s.user_id AND reward_day=s.reward_day;
 remaining:=greatest(0,(rules->>'dailyCap')::bigint-d.earned);secondary_remaining:=greatest(0,(rules->>'secondaryDailyCap')::bigint-d.secondary_earned);
 secondary:=f->>'mode' IN ('practice','challenge','friend_challenge','bot') OR COALESCE((f->>'opponentIsBot')::boolean,false);
 multiplier:=CASE WHEN secondary THEN (rules->>'secondaryMultiplier')::numeric ELSE 1 END;
 is_natural:=f->>'reason' IN ('completed','normal','questions_complete');
 question_eligible:=s.source_kind='match_completed' AND (is_natural OR (f->>'reason' IN ('surrender','forfeit','disconnect') AND f->>'winnerId'=s.user_id::text));
 IF NOT s.eligible THEN question_eligible:=false;is_natural:=false;term_reason:='not_enrolled'; END IF;
 SELECT count(*) INTO accepted FROM jsonb_array_elements(f->'questions') x WHERE x->>'accepted'='true';
 engaged:=question_eligible AND is_natural AND n>=3 AND accepted>=ceil(n*.8);
 IF question_eligible THEN
  FOR q IN SELECT value FROM jsonb_array_elements(f->'questions') ORDER BY (value->>'index')::integer LOOP
   IF q->>'accepted'<>'true' OR seen ? (q->>'itemId') THEN CONTINUE; END IF;
   seen:=seen||jsonb_build_object(q->>'itemId',true);
   SELECT * INTO it FROM progression_user_items WHERE epoch_id=s.epoch_id AND user_id=s.user_id AND item_id=q->>'itemId';
   IF FOUND AND s.completed_at_ms<it.last_credited_at_ms+86400000 THEN
    IF NOT limitations ? 'repeated_questions' THEN limitations:=limitations||'"repeated_questions"'::jsonb; END IF;
    CONTINUE;
   END IF;
   fresh:=fresh+1;
   IF q->>'correct'='true' THEN
    correct_count:=correct_count+1;
    IF it.first_incorrect_at_ms IS NOT NULL AND NOT COALESCE(it.corrected,false) AND s.completed_at_ms>=it.first_incorrect_at_ms+86400000 THEN fixed_count:=fixed_count+1;it.corrected:=true; END IF;
   END IF;
   requested:=floor(((rules->>'attemptXp')::bigint+CASE WHEN q->>'correct'='true' THEN (rules->>'correctXp')::bigint ELSE 0 END)*multiplier);
   granted:=least(requested,remaining,CASE WHEN secondary THEN secondary_remaining ELSE remaining END);
   remaining:=remaining-granted;IF secondary THEN secondary_remaining:=secondary_remaining-granted;secondary_delta:=secondary_delta+granted; END IF;
   line_no:=line_no+1;question_requested:=question_requested+requested;question_granted:=question_granted+granted;total_delta:=total_delta+granted;
   items:=items||jsonb_build_array(jsonb_build_object('itemId',q->>'itemId','questionId',q->>'questionId','topicId',q->>'topicId','correct',(q->>'correct')::boolean,'requested',requested,'granted',granted));
   INSERT INTO progression_user_items(epoch_id,user_id,item_id,last_credited_at_ms,first_incorrect_at_ms,corrected,last_source_id)
   VALUES(s.epoch_id,s.user_id,q->>'itemId',s.completed_at_ms,CASE WHEN q->>'correct'='false' THEN s.completed_at_ms ELSE it.first_incorrect_at_ms END,COALESCE(it.corrected,false),s.id)
   ON CONFLICT(epoch_id,user_id,item_id) DO UPDATE SET last_credited_at_ms=EXCLUDED.last_credited_at_ms,first_incorrect_at_ms=COALESCE(progression_user_items.first_incorrect_at_ms,EXCLUDED.first_incorrect_at_ms),corrected=EXCLUDED.corrected,last_source_id=EXCLUDED.last_source_id;
   INSERT INTO progression_ledger(source_id,epoch_id,user_id,component,line,scope,item_id,requested,granted) VALUES(s.id,s.epoch_id,s.user_id,'questions',line_no,'overall',q->>'itemId',requested,granted);
   INSERT INTO progression_ledger(source_id,epoch_id,user_id,component,line,scope,topic_id,item_id,requested,granted) VALUES(s.id,s.epoch_id,s.user_id,'questions',line_no,'topic',(q->>'topicId')::uuid,q->>'itemId',requested,granted);
   INSERT INTO progression_topics(epoch_id,user_id,topic_id,xp,revision) VALUES(s.epoch_id,s.user_id,(q->>'topicId')::uuid,granted,1) ON CONFLICT(epoch_id,user_id,topic_id) DO UPDATE SET xp=progression_topics.xp+EXCLUDED.xp,revision=progression_topics.revision+1,last_activity_at=now();
  END LOOP;
 END IF;
 achievement_match:=engaged AND n>=7 AND fresh>=ceil(n*.8) AND correct_count>0;
 perfect:=engaged AND n>=7 AND fresh=n AND correct_count=n;
 qualified_win:=COALESCE(NOT secondary AND f->>'mode' IN ('ranked','tournament') AND engaged AND f->>'winnerId'=s.user_id::text AND COALESCE((f->>'opponentAnswered')::integer,0)>=ceil(n*.8) AND fresh>=least(3,n) AND length(COALESCE(f->>'opponentId',''))>0,false);
 IF qualified_win THEN
  INSERT INTO progression_opponent_daily(epoch_id,user_id,opponent_id,reward_day) VALUES(s.epoch_id,s.user_id,f->>'opponentId',s.reward_day) ON CONFLICT DO NOTHING;
  SELECT o.encounters INTO encounters FROM progression_opponent_daily o WHERE o.epoch_id=s.epoch_id AND o.user_id=s.user_id AND o.opponent_id=f->>'opponentId' AND o.reward_day=s.reward_day;
  IF encounters>=3 THEN qualified_win:=false;limitations:=limitations||'"opponent_limit"'::jsonb;
  ELSE UPDATE progression_opponent_daily SET encounters=encounters+1 WHERE epoch_id=s.epoch_id AND user_id=s.user_id AND opponent_id=f->>'opponentId' AND reward_day=s.reward_day; END IF;
 END IF;
 human_win:=qualified_win AND achievement_match;
 IF engaged THEN
  d.fresh_attempts:=d.fresh_attempts+fresh;d.fresh_correct:=d.fresh_correct+correct_count;
  IF NOT d.qualified AND d.fresh_attempts>=5 AND d.fresh_correct>=1 THEN d.qualified:=true;day_new:=true; END IF;
 END IF;
 components:=jsonb_build_array(jsonb_build_object('key','questions','requested',question_requested,'granted',question_granted));
 FOREACH key IN ARRAY ARRAY['completion','competitive_win','learning_day'] LOOP
  requested:=CASE key WHEN 'completion' THEN CASE WHEN engaged THEN floor((rules->>'completionPerQuestion')::bigint*least(fresh,(rules->>'completionQuestionCap')::integer)*multiplier) ELSE 0 END WHEN 'competitive_win' THEN CASE WHEN qualified_win THEN (rules->>'winXp')::bigint ELSE 0 END ELSE CASE WHEN d.qualified AND NOT d.bonus_processed THEN (rules->>'dailyXp')::bigint ELSE 0 END END;
  granted:=least(requested,remaining,CASE WHEN secondary AND key='completion' THEN secondary_remaining ELSE remaining END);
  remaining:=remaining-granted;IF secondary AND key='completion' THEN secondary_remaining:=secondary_remaining-granted;secondary_delta:=secondary_delta+granted; END IF;
  total_delta:=total_delta+granted;line_no:=line_no+1;
  IF requested>0 THEN INSERT INTO progression_ledger(source_id,epoch_id,user_id,component,line,scope,requested,granted) VALUES(s.id,s.epoch_id,s.user_id,key,line_no,'overall',requested,granted); END IF;
  components:=components||jsonb_build_array(jsonb_build_object('key',key,'requested',requested,'granted',granted));
 END LOOP;
 IF d.qualified THEN d.bonus_processed:=true; END IF;
 UPDATE progression_daily SET earned=earned+total_delta,secondary_earned=secondary_earned+secondary_delta,fresh_attempts=d.fresh_attempts,fresh_correct=d.fresh_correct,qualified=d.qualified,bonus_processed=d.bonus_processed WHERE epoch_id=s.epoch_id AND user_id=s.user_id AND reward_day=s.reward_day;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(components) x WHERE (x->>'granted')::bigint<(x->>'requested')::bigint) THEN limitations:=limitations||jsonb_build_array(CASE WHEN secondary AND secondary_remaining=0 THEN 'secondary_daily_cap' ELSE 'daily_cap' END); END IF;
 IF s.source_kind='tournament_completed' AND s.eligible THEN
  SELECT count(*) INTO human_games FROM progression_sources g WHERE g.epoch_id=s.epoch_id AND g.user_id=s.user_id AND g.source_kind='match_completed' AND g.status='applied' AND NOT g.invalidated AND g.facts->>'tournamentId'=f->>'tournamentId' AND g.facts->>'opponentIsBot'='false' AND g.evidence->>'achievementMatch'='true';
  t_debut:=COALESCE((f->>'tournamentEligible')::boolean,false) AND COALESCE((f->>'tournamentHumanParticipants')::integer,0)>=8 AND human_games>=2;
  t_champion:=t_debut AND COALESCE((f->>'tournamentChampion')::boolean,false) AND NOT COALESCE((f->>'tournamentBotInfluenced')::boolean,true);
 END IF;
 counters:=a.counters||jsonb_build_object('first_completion',COALESCE((a.counters->>'first_completion')::bigint,0)+achievement_match::int,'completed_sessions',COALESCE((a.counters->>'completed_sessions')::bigint,0)+achievement_match::int,'correct_answers',COALESCE((a.counters->>'correct_answers')::bigint,0)+correct_count,'human_wins',COALESCE((a.counters->>'human_wins')::bigint,0)+human_win::int,'perfect_match',COALESCE((a.counters->>'perfect_match')::bigint,0)+perfect::int,'learning_days',COALESCE((a.counters->>'learning_days')::bigint,0)+day_new::int,'corrected_items',COALESCE((a.counters->>'corrected_items')::bigint,0)+fixed_count,'tournament_debut',COALESCE((a.counters->>'tournament_debut')::bigint,0)+t_debut::int,'tournament_champion',COALESCE((a.counters->>'tournament_champion')::bigint,0)+t_champion::int,'topic_breadth',(SELECT count(*) FROM progression_topics WHERE epoch_id=s.epoch_id AND user_id=s.user_id AND xp>=660));
 UPDATE progression_accounts SET xp=xp+total_delta,revision=revision+1,applied_sequence=greatest(applied_sequence,s.sequence),counters=counters WHERE epoch_id=s.epoch_id AND user_id=s.user_id RETURNING * INTO a;
 unlocks:=progression_sync_unlocks(s.epoch_id,s.user_id,s.id,cat);
 lvl_after:=progression_level(a.xp,cat->'overallThresholds');
 SELECT COALESCE(jsonb_agg(jsonb_build_object('topicId',x.topic_id,'name',i.name,'delta',x.delta,'xpAfter',t.xp,'levelAfter',(progression_level(t.xp,cat->'topicThresholds')->>'level')::integer) ORDER BY x.topic_id),'[]') INTO topics FROM (SELECT topic_id,sum(l.granted) delta FROM progression_ledger l WHERE source_id=s.id AND scope='topic' GROUP BY topic_id) x JOIN progression_topics t ON t.epoch_id=s.epoch_id AND t.user_id=s.user_id AND t.topic_id=x.topic_id JOIN progression_topic_identity i ON i.id=x.topic_id;
 IF fresh=0 AND NOT t_debut AND NOT t_champion THEN term_status:='ineligible';term_reason:=COALESCE(term_reason,CASE WHEN question_eligible AND accepted>0 THEN 'repeated_questions' ELSE f->>'reason' END); END IF;
 receipt:=jsonb_build_object('schemaVersion',1,'sourceId',s.id,'matchId',s.match_id,'status',term_status,'reason',term_reason,'rulesVersion',s.rules_version,'catalogueVersion',s.catalogue_version,'revision',a.revision,'completedAt',to_timestamp(s.completed_at_ms/1000.0),'overall',jsonb_build_object('xpBefore',xp_before,'xpAfter',a.xp,'delta',total_delta,'levelBefore',(lvl_before->>'level')::integer,'levelAfter',(lvl_after->>'level')::integer,'levelStartXp',lvl_after->'levelStartXp','nextLevelXp',lvl_after->'nextLevelXp','xpRemaining',lvl_after->'xpRemaining'),'components',components,'topics',topics,'unlocks',unlocks,'limitations',limitations);
 UPDATE progression_sources SET status=term_status,applied_at=now(),last_error=NULL,receipt=receipt,evidence=jsonb_build_object('items',items,'freshAttempts',fresh,'freshCorrect',correct_count,'engaged',engaged,'achievementMatch',achievement_match,'humanWin',human_win,'perfect',perfect,'tournamentDebut',t_debut,'tournamentChampion',t_champion),attempts=attempts+1 WHERE id=s.id;
 INSERT INTO progression_delivery_outbox(epoch_id,user_id,source_id,revision,payload) VALUES(s.epoch_id,s.user_id,s.id,a.revision,jsonb_build_object('type','progression_changed','revision',a.revision,'sourceId',s.id,'unlocks',unlocks)) ON CONFLICT(source_id) DO NOTHING;
 RETURN receipt;
END $$;

CREATE OR REPLACE FUNCTION update_progression_profile(p_user uuid,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE a progression_accounts%ROWTYPE;c progression_control%ROWTYPE;cat jsonb;sel jsonb;pref jsonb;k text;v jsonb;h text;old progression_mutations%ROWTYPE;response jsonb;
BEGIN
 IF length(COALESCE(p_request->>'requestId','')) NOT BETWEEN 8 AND 100 OR COALESCE(p_request->>'expectedRevision','') !~ '^[0-9]+$' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_request) AS fields(k) WHERE fields.k NOT IN ('requestId','expectedRevision','selections','preferences')) THEN RAISE EXCEPTION 'INVALID_REQUEST'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user::text||':'||(p_request->>'requestId'),0));
 h:=encode(digest(p_request::text,'sha256'),'hex');
 SELECT * INTO old FROM progression_mutations WHERE actor_id=p_user AND request_id=p_request->>'requestId';
 IF FOUND THEN IF old.request_hash<>h OR old.operation<>'profile' THEN RAISE EXCEPTION 'REQUEST_CONFLICT'; END IF; RETURN old.response; END IF;
 SELECT * INTO c FROM progression_control WHERE singleton;
 IF c.ui_enabled AND (c.starts_at IS NULL OR c.starts_at<=now()) THEN
  INSERT INTO progression_accounts(epoch_id,user_id,enrolled)
  SELECT c.epoch_id,p_user,true WHERE EXISTS(SELECT 1 FROM progression_accounts WHERE epoch_id=c.epoch_id AND user_id=p_user AND enrolled)
   OR (('x'||substr(encode(digest(p_user::text,'sha256'),'hex'),1,8))::bit(32)::bigint%100)<c.cohort_percent
  ON CONFLICT(epoch_id,user_id) DO UPDATE SET enrolled=progression_accounts.enrolled OR EXCLUDED.enrolled;
 END IF;
 SELECT * INTO a FROM progression_accounts WHERE epoch_id=c.epoch_id AND user_id=p_user FOR UPDATE;
 IF NOT FOUND OR NOT a.enrolled OR NOT c.ui_enabled THEN RAISE EXCEPTION 'PROGRESSION_UNAVAILABLE'; END IF;
 IF a.revision<>(p_request->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 SELECT catalogue INTO cat FROM progression_releases WHERE rules_version=c.rules_version AND catalogue_version=c.catalogue_version;
 sel:=a.selections;pref:=a.preferences;
 IF p_request ? 'selections' THEN
  sel:=p_request->'selections';
  IF jsonb_typeof(sel)<>'object' OR NOT sel ?& ARRAY['titleId','frameId','coverId','showcaseIds'] OR (SELECT count(*) FROM jsonb_object_keys(sel))<>4 OR jsonb_typeof(sel->'showcaseIds')<>'array' OR jsonb_array_length(sel->'showcaseIds')>3 OR (SELECT count(DISTINCT value) FROM jsonb_array_elements(sel->'showcaseIds'))<>jsonb_array_length(sel->'showcaseIds') THEN RAISE EXCEPTION 'INVALID_SELECTION'; END IF;
  FOREACH k IN ARRAY ARRAY['titleId','frameId','coverId'] LOOP
   IF jsonb_typeof(sel->k) NOT IN ('string','null') THEN RAISE EXCEPTION 'INVALID_SELECTION'; END IF;
   IF sel->>k IS NOT NULL AND NOT EXISTS(SELECT 1 FROM progression_entitlement_grants g JOIN LATERAL jsonb_array_elements(cat->'rewards') d ON d->>'id'=g.definition_id WHERE g.epoch_id=c.epoch_id AND g.user_id=p_user AND g.instance_id=sel->>k AND g.valid AND d->>'kind'=replace(k,'Id','')) THEN RAISE EXCEPTION 'INVALID_SELECTION'; END IF;
  END LOOP;
  FOR v IN SELECT value FROM jsonb_array_elements(sel->'showcaseIds') LOOP
   IF jsonb_typeof(v)<>'string' OR NOT EXISTS(SELECT 1 FROM progression_achievements WHERE epoch_id=c.epoch_id AND user_id=p_user AND achievement_id=v#>>'{}' AND valid) THEN RAISE EXCEPTION 'INVALID_SELECTION'; END IF;
  END LOOP;
 END IF;
 IF p_request ? 'preferences' THEN
  IF jsonb_typeof(p_request->'preferences')<>'object' THEN RAISE EXCEPTION 'INVALID_PREFERENCES'; END IF;
  FOR k,v IN SELECT * FROM jsonb_each(p_request->'preferences') LOOP
   IF k IN ('showPublicProgression','celebrationsEnabled','achievementNotifications') THEN IF jsonb_typeof(v)<>'boolean' THEN RAISE EXCEPTION 'INVALID_PREFERENCES'; END IF;
   ELSIF k IN ('topicProgressVisibility','achievementCollectionVisibility') THEN IF COALESCE(v#>>'{}','') NOT IN ('private','friends','public') THEN RAISE EXCEPTION 'INVALID_PREFERENCES'; END IF;
   ELSE RAISE EXCEPTION 'INVALID_PREFERENCES'; END IF;
  END LOOP;
  pref:=pref||(p_request->'preferences');
 END IF;
 UPDATE progression_accounts SET selections=sel,preferences=pref,revision=revision+1 WHERE epoch_id=c.epoch_id AND user_id=p_user RETURNING * INTO a;
 response:=jsonb_build_object('success',true,'revision',a.revision,'selections',a.selections,'preferences',a.preferences);
 INSERT INTO progression_mutations(actor_id,request_id,operation,request_hash,response) VALUES(p_user,p_request->>'requestId','profile',h,response);
 RETURN response;
END $$;

CREATE OR REPLACE FUNCTION progression_correct_source(p_actor uuid,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE c progression_control%ROWTYPE;a progression_accounts%ROWTYPE;s progression_sources%ROWTYPE;correction progression_sources%ROWTYPE;old progression_mutations%ROWTYPE;
 cat jsonb;counters jsonb;impact jsonb;topics jsonb:='[]';revoked_ach jsonb:='[]';revoked_rewards jsonb:='[]';granted_rewards jsonb:='[]';new_achievements jsonb:='[]';r jsonb;t record;def jsonb;m jsonb;eligible boolean;new_xp bigint;delta bigint;topic_xp bigint;sum_topics bigint:=0;preview_hash text;request_hash text;response jsonb;receipt jsonb;unlocks jsonb;before_level jsonb;after_level jsonb;line_no integer:=0;u uuid;op text;
BEGIN
 op:=p_request->>'operation';
 IF COALESCE(op,'') NOT IN ('invalidate','grant') OR length(trim(COALESCE(p_request->>'reason',''))) NOT BETWEEN 5 AND 1000 OR COALESCE(p_request->>'expectedRevision','') !~ '^[0-9]+$' THEN RAISE EXCEPTION 'INVALID_CORRECTION'; END IF;
 SELECT * INTO c FROM progression_control WHERE singleton;
 IF op='invalidate' THEN SELECT * INTO s FROM progression_sources WHERE id=(p_request->>'sourceId')::uuid; IF NOT FOUND OR s.epoch_id<>c.epoch_id OR s.source_kind NOT IN ('match_completed','tournament_completed') THEN RAISE EXCEPTION 'SOURCE_UNAVAILABLE'; END IF;u:=s.user_id;
 ELSE u:=(p_request->>'userId')::uuid; END IF;
 IF NOT COALESCE((p_request->>'preview')::boolean,false) THEN
  IF length(COALESCE(p_request->>'requestId','')) NOT BETWEEN 8 AND 100 THEN RAISE EXCEPTION 'INVALID_REQUEST'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||(p_request->>'requestId'),0));
  request_hash:=encode(digest((p_request-'preview')::text,'sha256'),'hex');
  SELECT * INTO old FROM progression_mutations WHERE actor_id=p_actor AND request_id=p_request->>'requestId';
  IF FOUND THEN IF old.request_hash<>request_hash OR old.operation<>'correction' THEN RAISE EXCEPTION 'REQUEST_CONFLICT'; END IF; RETURN old.response; END IF;
  SELECT * INTO a FROM progression_accounts WHERE epoch_id=c.epoch_id AND user_id=u FOR UPDATE;
 ELSE SELECT * INTO a FROM progression_accounts WHERE epoch_id=c.epoch_id AND user_id=u; END IF;
 IF a.user_id IS NULL THEN RAISE EXCEPTION 'PLAYER_UNAVAILABLE'; END IF;
 IF a.revision<>(p_request->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 IF op='invalidate' THEN
  SELECT * INTO s FROM progression_sources WHERE id=s.id;
  IF s.invalidated THEN RAISE EXCEPTION 'ALREADY_CORRECTED'; END IF;
  SELECT -COALESCE(sum(l.granted),0) INTO delta FROM progression_ledger l WHERE source_id=s.id AND scope='overall';
  counters:=progression_rebuild_counters(a.epoch_id,u,s.id,false);
  SELECT COALESCE(jsonb_agg(jsonb_build_object('topicId',x.topic_id,'delta',-x.delta,'xpBefore',pt.xp,'xpAfter',pt.xp-x.delta) ORDER BY x.topic_id),'[]') INTO topics FROM (SELECT topic_id,sum(l.granted) delta FROM progression_ledger l WHERE source_id=s.id AND scope='topic' GROUP BY topic_id) x JOIN progression_topics pt ON pt.epoch_id=a.epoch_id AND pt.user_id=u AND pt.topic_id=x.topic_id;
 ELSE
  IF COALESCE(p_request->>'overallDelta','') !~ '^[0-9]+$' OR (p_request->>'overallDelta')::bigint NOT BETWEEN 1 AND 10000 OR jsonb_typeof(COALESCE(p_request->'topics','[]'))<>'array' OR jsonb_array_length(COALESCE(p_request->'topics','[]'))>50 THEN RAISE EXCEPTION 'INVALID_GRANT'; END IF;
  delta:=(p_request->>'overallDelta')::bigint;counters:=a.counters;
  FOR r IN SELECT value FROM jsonb_array_elements(COALESCE(p_request->'topics','[]')) LOOP
   IF COALESCE(r->>'delta','') !~ '^[0-9]+$' OR (r->>'delta')::bigint<=0 OR NOT EXISTS(SELECT 1 FROM progression_topic_identity WHERE id=(r->>'topicId')::uuid) OR EXISTS(SELECT 1 FROM jsonb_array_elements(topics) x WHERE x->>'topicId'=r->>'topicId') THEN RAISE EXCEPTION 'INVALID_TOPIC_ALLOCATION'; END IF;
   SELECT COALESCE((SELECT xp FROM progression_topics WHERE epoch_id=a.epoch_id AND user_id=u AND topic_id=(r->>'topicId')::uuid),0) INTO topic_xp;
   sum_topics:=sum_topics+(r->>'delta')::bigint;
   topics:=topics||jsonb_build_array(jsonb_build_object('topicId',r->>'topicId','delta',(r->>'delta')::bigint,'xpBefore',topic_xp,'xpAfter',topic_xp+(r->>'delta')::bigint));
  END LOOP;
  IF sum_topics>delta THEN RAISE EXCEPTION 'INVALID_TOPIC_ALLOCATION'; END IF;
 END IF;
 new_xp:=a.xp+delta;
 IF new_xp<0 OR new_xp>9007199254740991 OR EXISTS(SELECT 1 FROM jsonb_array_elements(topics) x WHERE (x->>'xpAfter')::bigint<0 OR (x->>'xpAfter')::bigint>9007199254740991) THEN RAISE EXCEPTION 'INVALID_XP_BOUNDS'; END IF;
 SELECT catalogue INTO cat FROM progression_releases WHERE rules_version=c.rules_version AND catalogue_version=c.catalogue_version;
 counters:=counters||jsonb_build_object('topic_breadth',(SELECT count(*) FROM (
  SELECT COALESCE((SELECT (x->>'xpAfter')::bigint FROM jsonb_array_elements(topics) x WHERE x->>'topicId'=pt.topic_id::text),pt.xp) xp FROM progression_topics pt WHERE pt.epoch_id=a.epoch_id AND pt.user_id=u
  UNION ALL SELECT (x->>'xpAfter')::bigint FROM jsonb_array_elements(topics) x WHERE NOT EXISTS(SELECT 1 FROM progression_topics pt WHERE pt.epoch_id=a.epoch_id AND pt.user_id=u AND pt.topic_id=(x->>'topicId')::uuid)
 ) projected WHERE projected.xp>=660));
 FOR def IN SELECT value FROM jsonb_array_elements(cat->'achievements') LOOP
  IF COALESCE((counters->>(def->>'family'))::bigint,0)>=(def->>'threshold')::bigint AND NOT EXISTS(SELECT 1 FROM progression_achievements WHERE epoch_id=a.epoch_id AND user_id=u AND achievement_id=def->>'id' AND valid) THEN new_achievements:=new_achievements||jsonb_build_array(def->>'id'); END IF;
  IF COALESCE((counters->>(def->>'family'))::bigint,0)<(def->>'threshold')::bigint AND EXISTS(SELECT 1 FROM progression_achievements WHERE epoch_id=a.epoch_id AND user_id=u AND achievement_id=def->>'id' AND valid) THEN revoked_ach:=revoked_ach||jsonb_build_array(def->>'id'); END IF;
 END LOOP;
 FOR t IN SELECT DISTINCT instance_id,definition_id,topic_id FROM progression_entitlement_grants WHERE epoch_id=a.epoch_id AND user_id=u AND valid LOOP
  eligible:=false;
  FOR def IN SELECT value FROM jsonb_array_elements(cat->'achievements') WHERE value->'rewardIds' ? t.definition_id LOOP IF COALESCE((counters->>(def->>'family'))::bigint,0)>=(def->>'threshold')::bigint THEN eligible:=true; END IF; END LOOP;
  FOR m IN SELECT value FROM jsonb_array_elements(cat->'milestones') WHERE value->'rewardIds' ? t.definition_id LOOP
   IF m->>'scope'='overall' THEN topic_xp:=new_xp;
   ELSE SELECT COALESCE((SELECT (x->>'xpAfter')::bigint FROM jsonb_array_elements(topics) x WHERE x->>'topicId'=t.topic_id::text),(SELECT xp FROM progression_topics WHERE epoch_id=a.epoch_id AND user_id=u AND topic_id=t.topic_id),0) INTO topic_xp; END IF;
   IF (progression_level(topic_xp,CASE WHEN m->>'scope'='overall' THEN cat->'overallThresholds' ELSE cat->'topicThresholds' END)->>'level')::integer>=(m->>'level')::integer THEN eligible:=true; END IF;
  END LOOP;
  IF NOT eligible THEN revoked_rewards:=revoked_rewards||jsonb_build_array(t.instance_id); END IF;
 END LOOP;
 FOR def IN SELECT value FROM jsonb_array_elements(cat->'rewards') WHERE NOT COALESCE((value->>'retired')::boolean,false) LOOP
  IF def ? 'topicLevel' THEN
   FOR r IN SELECT value FROM jsonb_array_elements(topics) LOOP
    IF (progression_level((r->>'xpAfter')::bigint,cat->'topicThresholds')->>'level')::int>=(def->>'topicLevel')::int AND NOT EXISTS(SELECT 1 FROM progression_entitlement_grants WHERE epoch_id=a.epoch_id AND user_id=u AND instance_id=(def->>'id')||':'||(r->>'topicId') AND valid) THEN granted_rewards:=granted_rewards||jsonb_build_array((def->>'id')||':'||(r->>'topicId')); END IF;
   END LOOP;
  ELSE
   eligible:=EXISTS(SELECT 1 FROM jsonb_array_elements(cat->'milestones') ms WHERE ms->>'scope'='overall' AND ms->'rewardIds' ? (def->>'id') AND (progression_level(new_xp,cat->'overallThresholds')->>'level')::int>=(ms->>'level')::int)
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(cat->'achievements') ad WHERE ad->'rewardIds' ? (def->>'id') AND COALESCE((counters->>(ad->>'family'))::bigint,0)>=(ad->>'threshold')::bigint);
   IF eligible AND NOT EXISTS(SELECT 1 FROM progression_entitlement_grants WHERE epoch_id=a.epoch_id AND user_id=u AND instance_id=def->>'id' AND valid) THEN granted_rewards:=granted_rewards||jsonb_build_array(def->>'id'); END IF;
  END IF;
 END LOOP;
 impact:=jsonb_build_object('userId',u,'sourceId',s.id,'overallBefore',a.xp,'overallAfter',new_xp,'overallDelta',delta,'topics',topics,'countersBefore',a.counters,'countersAfter',counters,'revokedAchievements',revoked_ach,'revokedRewards',revoked_rewards,'newAchievements',new_achievements,'grantedRewards',granted_rewards,'overallLevelBefore',progression_level(a.xp,cat->'overallThresholds')->'level','overallLevelAfter',progression_level(new_xp,cat->'overallThresholds')->'level');
 preview_hash:=encode(digest(jsonb_build_object('request',p_request-ARRAY['preview','previewHash','requestId'],'impact',impact,'revision',a.revision)::text,'sha256'),'hex');
 response:=jsonb_build_object('previewHash',preview_hash,'expectedRevision',a.revision,'impact',impact);
 IF COALESCE((p_request->>'preview')::boolean,false) THEN RETURN response; END IF;
 IF p_request->>'previewHash' IS DISTINCT FROM preview_hash THEN RAISE EXCEPTION 'PREVIEW_CHANGED'; END IF;
 UPDATE progression_accounts SET capture_sequence=capture_sequence+1 WHERE epoch_id=a.epoch_id AND user_id=u RETURNING * INTO a;
 INSERT INTO progression_sources(epoch_id,user_id,sequence,source_kind,logical_source_id,rules_version,catalogue_version,completed_at_ms,reward_day,source_hash,facts,status)
 VALUES(a.epoch_id,u,a.capture_sequence,'admin_correction',p_actor::text||':'||(p_request->>'requestId'),c.rules_version,c.catalogue_version,floor(extract(epoch FROM now())*1000),(now() AT TIME ZONE 'UTC')::date,request_hash,jsonb_build_object('operation',op,'originalSourceId',s.id,'reason','support_correction','allocation',topics,'overallDelta',delta),'applied') RETURNING * INTO correction;
 INSERT INTO progression_ledger(source_id,epoch_id,user_id,component,line,scope,requested,granted,correction_of) VALUES(correction.id,a.epoch_id,u,'correction',0,'overall',delta,delta,s.id);
 FOR r IN SELECT value FROM jsonb_array_elements(topics) LOOP
  line_no:=line_no+1;
  INSERT INTO progression_ledger(source_id,epoch_id,user_id,component,line,scope,topic_id,requested,granted,correction_of) VALUES(correction.id,a.epoch_id,u,'correction',line_no,'topic',(r->>'topicId')::uuid,(r->>'delta')::bigint,(r->>'delta')::bigint,s.id);
  INSERT INTO progression_topics(epoch_id,user_id,topic_id,xp,revision) VALUES(a.epoch_id,u,(r->>'topicId')::uuid,(r->>'xpAfter')::bigint,1) ON CONFLICT(epoch_id,user_id,topic_id) DO UPDATE SET xp=EXCLUDED.xp,revision=progression_topics.revision+1,last_activity_at=now();
 END LOOP;
 IF op='invalidate' THEN
  UPDATE progression_sources AS original SET invalidated=true,correction_source_id=correction.id,status=CASE WHEN status IN ('pending','review_required') THEN 'ineligible' ELSE status END,receipt=CASE WHEN original.receipt IS NULL THEN jsonb_build_object('schemaVersion',1,'sourceId',id,'matchId',match_id,'status','ineligible','reason','admin_invalidated','rulesVersion',rules_version,'catalogueVersion',catalogue_version,'revision',a.revision+1,'completedAt',to_timestamp(completed_at_ms/1000.0),'overall',jsonb_build_object('xpBefore',a.xp,'xpAfter',a.xp,'delta',0,'levelBefore',(progression_level(a.xp,cat->'overallThresholds')->>'level')::int,'levelAfter',(progression_level(a.xp,cat->'overallThresholds')->>'level')::int,'levelStartXp',progression_level(a.xp,cat->'overallThresholds')->'levelStartXp','nextLevelXp',progression_level(a.xp,cat->'overallThresholds')->'nextLevelXp','xpRemaining',progression_level(a.xp,cat->'overallThresholds')->'xpRemaining'),'components','[]'::jsonb,'topics','[]'::jsonb,'unlocks','[]'::jsonb,'limitations','[]'::jsonb) ELSE original.receipt END WHERE original.id=s.id;
  -- Keep historical XP budgets consumed, but remove invalid factual qualification.
  UPDATE progression_daily daily SET fresh_attempts=valid.attempts,fresh_correct=valid.correct,qualified=valid.attempts>=5 AND valid.correct>=1
  FROM (SELECT COALESCE(sum((src.evidence->>'freshAttempts')::bigint),0) attempts,COALESCE(sum((src.evidence->>'freshCorrect')::bigint),0) correct FROM progression_sources src WHERE src.epoch_id=a.epoch_id AND src.user_id=u AND src.reward_day=s.reward_day AND src.status='applied' AND NOT src.invalidated AND src.evidence->>'engaged'='true') valid
  WHERE daily.epoch_id=a.epoch_id AND daily.user_id=u AND daily.reward_day=s.reward_day;
  -- Freshness remains conservative. Rebuild mistake evidence from surviving credits.
  UPDATE progression_user_items it SET first_incorrect_at_ms=(SELECT min(src.completed_at_ms) FROM progression_sources src CROSS JOIN LATERAL jsonb_array_elements(COALESCE(src.evidence->'items','[]')) q WHERE src.epoch_id=a.epoch_id AND src.user_id=u AND src.status='applied' AND NOT src.invalidated AND q->>'itemId'=it.item_id AND q->>'correct'='false'),corrected=EXISTS(SELECT 1 FROM progression_sources wrong CROSS JOIN LATERAL jsonb_array_elements(COALESCE(wrong.evidence->'items','[]')) w JOIN progression_sources right_src ON right_src.epoch_id=a.epoch_id AND right_src.user_id=u AND right_src.status='applied' AND NOT right_src.invalidated AND right_src.completed_at_ms>=wrong.completed_at_ms+86400000 CROSS JOIN LATERAL jsonb_array_elements(COALESCE(right_src.evidence->'items','[]')) q WHERE wrong.epoch_id=a.epoch_id AND wrong.user_id=u AND wrong.status='applied' AND NOT wrong.invalidated AND w->>'itemId'=it.item_id AND w->>'correct'='false' AND q->>'itemId'=it.item_id AND q->>'correct'='true') WHERE it.epoch_id=a.epoch_id AND it.user_id=u AND EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(s.evidence->'items','[]')) q WHERE q->>'itemId'=it.item_id);
 END IF;
 counters:=counters||jsonb_build_object('topic_breadth',(SELECT count(*) FROM progression_topics WHERE epoch_id=a.epoch_id AND user_id=u AND xp>=660));
 UPDATE progression_accounts SET xp=new_xp,revision=revision+1,counters=counters,applied_sequence=greatest(applied_sequence,correction.sequence) WHERE epoch_id=a.epoch_id AND user_id=u RETURNING * INTO a;
 unlocks:=progression_sync_unlocks(a.epoch_id,u,correction.id,cat);
 before_level:=progression_level(new_xp-delta,cat->'overallThresholds');after_level:=progression_level(new_xp,cat->'overallThresholds');
 receipt:=jsonb_build_object('schemaVersion',1,'sourceId',correction.id,'matchId',NULL,'status','applied','reason','support_correction','rulesVersion',c.rules_version,'catalogueVersion',c.catalogue_version,'revision',a.revision,'completedAt',now(),'overall',jsonb_build_object('xpBefore',new_xp-delta,'xpAfter',new_xp,'delta',delta,'levelBefore',(before_level->>'level')::int,'levelAfter',(after_level->>'level')::int,'levelStartXp',after_level->'levelStartXp','nextLevelXp',after_level->'nextLevelXp','xpRemaining',after_level->'xpRemaining'),'components',jsonb_build_array(jsonb_build_object('key','correction','requested',delta,'granted',delta)),'topics',COALESCE((SELECT jsonb_agg(x||jsonb_build_object('name',i.name,'levelAfter',(progression_level((x->>'xpAfter')::bigint,cat->'topicThresholds')->>'level')::int)) FROM jsonb_array_elements(topics) x JOIN progression_topic_identity i ON i.id=(x->>'topicId')::uuid),'[]'),'unlocks',unlocks,'limitations','[]'::jsonb,'correctionSourceId',s.id);
 UPDATE progression_sources SET receipt=receipt,applied_at=now() WHERE id=correction.id;
 INSERT INTO progression_delivery_outbox(epoch_id,user_id,source_id,revision,payload) VALUES(a.epoch_id,u,correction.id,a.revision,jsonb_build_object('type','progression_changed','revision',a.revision,'sourceId',correction.id,'unlocks',unlocks,'correction',true));
 response:=response||jsonb_build_object('success',true,'receipt',receipt,'revision',a.revision);
 INSERT INTO progression_mutations(actor_id,request_id,operation,subject_user_id,request_hash,response) VALUES(p_actor,p_request->>'requestId','correction',u,request_hash,response);
 INSERT INTO progression_admin_audit(actor_id,user_id,operation,request_id,reason,data) VALUES(p_actor,u,'correction',p_request->>'requestId',p_request->>'reason',impact||jsonb_build_object('correctionSourceId',correction.id));
 INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,old_value,new_value,metadata) VALUES(p_actor,'progression_correct','progression',u::text,jsonb_build_object('xp',new_xp-delta),jsonb_build_object('xp',new_xp),jsonb_build_object('reason',p_request->>'reason','requestId',p_request->>'requestId','correctionSourceId',correction.id));
 RETURN response;
END $$;

CREATE OR REPLACE FUNCTION progression_get_config() RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE c progression_control%ROWTYPE;
BEGIN
 SELECT * INTO c FROM progression_control WHERE singleton;
 IF c.scheduled_at<=now() THEN
  UPDATE progression_control SET rules_version=scheduled_rules_version,catalogue_version=scheduled_catalogue_version,scheduled_rules_version=NULL,scheduled_catalogue_version=NULL,scheduled_at=NULL,revision=revision+1,updated_at=now() WHERE singleton AND scheduled_at<=now() RETURNING * INTO c;
  IF NOT FOUND THEN SELECT * INTO c FROM progression_control WHERE singleton; END IF;
 END IF;
 RETURN jsonb_build_object('epochId',c.epoch_id,'rulesVersion',c.rules_version,'catalogueVersion',c.catalogue_version,'captureEnabled',c.capture_enabled,'applyEnabled',c.apply_enabled,'uiEnabled',c.ui_enabled,'notificationsEnabled',c.notifications_enabled,'startsAt',c.starts_at,'cohortPercent',c.cohort_percent,'revision',c.revision,'scheduledAt',c.scheduled_at);
END $$;

CREATE OR REPLACE FUNCTION progression_publish_release(p_actor uuid,p_request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE c progression_control%ROWTYPE;base jsonb;cat jsonb;d jsonb;b jsonb;r jsonb;flags jsonb;k text;v jsonb;arr jsonb;oldarr jsonb;i integer;n bigint;prior bigint;h text;req_hash text;old progression_mutations%ROWTYPE;response jsonb;impact jsonb;activate_at timestamptz;
BEGIN
 IF COALESCE(p_request->>'expectedRevision','') !~ '^[0-9]+$' THEN RAISE EXCEPTION 'INVALID_REQUEST'; END IF;
 IF NOT COALESCE((p_request->>'preview')::boolean,false) THEN
  IF length(COALESCE(p_request->>'requestId','')) NOT BETWEEN 8 AND 100 THEN RAISE EXCEPTION 'INVALID_REQUEST'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||(p_request->>'requestId'),0));
  req_hash:=encode(digest((p_request-'preview')::text,'sha256'),'hex');
  SELECT * INTO old FROM progression_mutations WHERE actor_id=p_actor AND request_id=p_request->>'requestId';
  IF FOUND THEN IF old.operation<>'publish' OR old.request_hash<>req_hash THEN RAISE EXCEPTION 'REQUEST_CONFLICT'; END IF;RETURN old.response; END IF;
  SELECT * INTO c FROM progression_control WHERE singleton FOR UPDATE;
 ELSE SELECT * INTO c FROM progression_control WHERE singleton; END IF;
 IF c.revision<>(p_request->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'STALE_REVISION'; END IF;
 SELECT catalogue INTO base FROM progression_releases WHERE rules_version=c.rules_version AND catalogue_version=c.catalogue_version;
 cat:=COALESCE(p_request->'catalogue',base);flags:=COALESCE(p_request->'flags','{}');
 IF jsonb_typeof(flags)<>'object' THEN RAISE EXCEPTION 'INVALID_FLAGS'; END IF;
 FOR k,v IN SELECT * FROM jsonb_each(flags) LOOP
  IF k IN ('captureEnabled','applyEnabled','uiEnabled','notificationsEnabled') THEN IF jsonb_typeof(v)<>'boolean' THEN RAISE EXCEPTION 'INVALID_FLAGS'; END IF;
  ELSIF k='cohortPercent' THEN IF v::text !~ '^[0-9]+$' OR v::text::integer NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'INVALID_FLAGS'; END IF;
  ELSE RAISE EXCEPTION 'INVALID_FLAGS'; END IF;
 END LOOP;
 IF p_request ? 'catalogue' THEN
  IF jsonb_typeof(cat)<>'object' OR cat->>'schemaVersion'<>'1' OR COALESCE(cat->>'version','') !~ '^[a-z0-9][a-z0-9_.-]{0,63}$' OR COALESCE(cat->>'rulesVersion','') !~ '^[a-z0-9][a-z0-9_.-]{0,63}$' OR jsonb_typeof(cat->'rules')<>'object' OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(cat->'rules') key) IS DISTINCT FROM (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(base->'rules') key) THEN RAISE EXCEPTION 'INVALID_CATALOGUE'; END IF;
  FOR k,v IN SELECT * FROM jsonb_each(cat->'rules') LOOP
   IF k='secondaryMultiplier' THEN IF v::text NOT IN ('0.25','0.5','0.75','1') THEN RAISE EXCEPTION 'INVALID_RULES'; END IF;
   ELSE IF v::text !~ '^[0-9]+$' OR v::text::bigint NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'INVALID_RULES'; END IF; END IF;
  END LOOP;
  IF (cat#>>'{rules,completionQuestionCap}')::int NOT BETWEEN 1 AND 1000 OR (cat#>>'{rules,dailyCap}')::int<1 OR (cat#>>'{rules,secondaryDailyCap}')::int>(cat#>>'{rules,dailyCap}')::int THEN RAISE EXCEPTION 'INVALID_RULES'; END IF;
  FOREACH k IN ARRAY ARRAY['overallThresholds','topicThresholds'] LOOP
   arr:=cat->k;oldarr:=base->k;
   IF jsonb_typeof(arr)<>'array' OR jsonb_array_length(arr)<jsonb_array_length(oldarr) OR jsonb_array_length(arr)>200 OR arr->>0<>'0' THEN RAISE EXCEPTION 'INVALID_THRESHOLDS'; END IF;
   prior:=-1;
   FOR i IN 0..jsonb_array_length(arr)-1 LOOP
    IF arr->>i !~ '^[0-9]+$' THEN RAISE EXCEPTION 'INVALID_THRESHOLDS'; END IF;n:=(arr->>i)::bigint;
    IF n<=prior OR n>9007199254740991 OR (i<jsonb_array_length(oldarr) AND arr->i<>oldarr->i) THEN RAISE EXCEPTION 'INVALID_THRESHOLDS'; END IF;prior:=n;
   END LOOP;
  END LOOP;
  IF jsonb_typeof(cat->'achievements')<>'array' OR jsonb_array_length(cat->'achievements')<>jsonb_array_length(base->'achievements') OR jsonb_typeof(cat->'rewards')<>'array' OR jsonb_array_length(cat->'rewards')<>jsonb_array_length(base->'rewards') OR cat->'milestones'<>base->'milestones' THEN RAISE EXCEPTION 'UNSUPPORTED_CATALOGUE_CHANGE'; END IF;
  FOREACH k IN ARRAY ARRAY['achievements','rewards'] LOOP
   FOR i IN 0..jsonb_array_length(cat->k)-1 LOOP
    d:=cat->k->i;b:=base->k->i;
    IF (d-ARRAY['name','description','requirement','retired'])<>(b-ARRAY['name','description','requirement','retired']) OR (d ? 'retired' AND jsonb_typeof(d->'retired')<>'boolean') THEN RAISE EXCEPTION 'UNSUPPORTED_CATALOGUE_CHANGE'; END IF;
    FOR r IN SELECT value FROM jsonb_each(d) WHERE key IN ('name','description','requirement') LOOP
     IF jsonb_typeof(r)<>'object' OR jsonb_typeof(r->'en')<>'string' OR jsonb_typeof(r->'uz')<>'string' OR length(trim(r->>'en')) NOT BETWEEN 1 AND 500 OR length(trim(r->>'uz')) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'INVALID_TRANSLATION'; END IF;
    END LOOP;
   END LOOP;
  END LOOP;
  IF EXISTS(SELECT 1 FROM progression_releases WHERE rules_version=cat->>'rulesVersion' AND catalogue_version=cat->>'version') THEN RAISE EXCEPTION 'RELEASE_EXISTS'; END IF;
 END IF;
 activate_at:=COALESCE((p_request->>'activateAt')::timestamptz,now());
 IF activate_at>now()+interval '365 days' THEN RAISE EXCEPTION 'INVALID_ACTIVATION'; END IF;
 h:=encode(digest((cat-ARRAY['hash','enabled','startsAt'])::text,'sha256'),'hex');cat:=cat||jsonb_build_object('hash',h);
 SELECT jsonb_build_object('retiredRewards',COALESCE(jsonb_agg(jsonb_build_object('id',reward.value->>'id','existingOwners',(SELECT count(DISTINCT user_id) FROM progression_entitlement_grants WHERE definition_id=reward.value->>'id' AND valid),'grantsPreserved',true)),'[]')) INTO impact FROM jsonb_array_elements(cat->'rewards') reward(value) WHERE reward.value->>'retired'='true';
 response:=jsonb_build_object('valid',true,'catalogue',cat,'expectedRevision',c.revision,'impact',impact,'activateAt',activate_at,'startsAt',COALESCE(c.starts_at,CASE WHEN COALESCE((flags->>'captureEnabled')::boolean,c.capture_enabled) THEN now() ELSE NULL END));
 IF COALESCE((p_request->>'preview')::boolean,false) THEN RETURN response; END IF;
 IF p_request ? 'catalogue' THEN
  INSERT INTO progression_releases(rules_version,catalogue_version,catalogue,hash,published_by,activates_at) VALUES(cat->>'rulesVersion',cat->>'version',cat,h,p_actor,activate_at);
  IF activate_at<=now() THEN c.rules_version:=cat->>'rulesVersion';c.catalogue_version:=cat->>'version';c.scheduled_at:=NULL;c.scheduled_rules_version:=NULL;c.scheduled_catalogue_version:=NULL;
  ELSE c.scheduled_at:=activate_at;c.scheduled_rules_version:=cat->>'rulesVersion';c.scheduled_catalogue_version:=cat->>'version'; END IF;
 END IF;
 c.capture_enabled:=COALESCE((flags->>'captureEnabled')::boolean,c.capture_enabled);c.apply_enabled:=COALESCE((flags->>'applyEnabled')::boolean,c.apply_enabled);c.ui_enabled:=COALESCE((flags->>'uiEnabled')::boolean,c.ui_enabled);c.notifications_enabled:=COALESCE((flags->>'notificationsEnabled')::boolean,c.notifications_enabled);c.cohort_percent:=COALESCE((flags->>'cohortPercent')::int,c.cohort_percent);
 IF c.capture_enabled AND c.starts_at IS NULL THEN c.starts_at:=now(); END IF;
 UPDATE progression_control SET rules_version=c.rules_version,catalogue_version=c.catalogue_version,capture_enabled=c.capture_enabled,apply_enabled=c.apply_enabled,ui_enabled=c.ui_enabled,notifications_enabled=c.notifications_enabled,cohort_percent=c.cohort_percent,starts_at=c.starts_at,revision=revision+1,updated_at=now(),scheduled_at=c.scheduled_at,scheduled_rules_version=c.scheduled_rules_version,scheduled_catalogue_version=c.scheduled_catalogue_version WHERE singleton RETURNING * INTO c;
 response:=response||jsonb_build_object('success',true,'revision',c.revision);
 INSERT INTO progression_mutations(actor_id,request_id,operation,request_hash,response) VALUES(p_actor,p_request->>'requestId','publish',req_hash,response);
 INSERT INTO progression_admin_audit(actor_id,operation,request_id,reason,data) VALUES(p_actor,'publish',p_request->>'requestId',COALESCE(p_request->>'reason','Progression configuration'),jsonb_build_object('rulesVersion',c.rules_version,'catalogueVersion',c.catalogue_version,'flags',flags,'impact',impact));
 INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,new_value,metadata) VALUES(p_actor,'progression_publish','progression',c.epoch_id,jsonb_build_object('revision',c.revision,'rulesVersion',c.rules_version,'catalogueVersion',c.catalogue_version,'flags',flags),jsonb_build_object('requestId',p_request->>'requestId'));
 RETURN response;
END $$;

CREATE OR REPLACE FUNCTION progression_retry_source(p_actor uuid,p_source uuid,p_request_id text,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
#variable_conflict use_variable
DECLARE s progression_sources%ROWTYPE;a progression_accounts%ROWTYPE;h text;old progression_mutations%ROWTYPE;r jsonb;
BEGIN
 IF length(p_request_id) NOT BETWEEN 8 AND 100 OR length(trim(p_reason)) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'INVALID_REQUEST'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_request_id,0));
 h:=encode(digest(jsonb_build_object('sourceId',p_source,'reason',p_reason)::text,'sha256'),'hex');
 SELECT * INTO old FROM progression_mutations WHERE actor_id=p_actor AND request_id=p_request_id;
 IF FOUND THEN IF old.operation<>'retry' OR old.request_hash<>h THEN RAISE EXCEPTION 'REQUEST_CONFLICT'; END IF; RETURN old.response; END IF;
 SELECT * INTO s FROM progression_sources WHERE id=p_source;
 IF NOT FOUND THEN RAISE EXCEPTION 'SOURCE_UNAVAILABLE'; END IF;
 SELECT * INTO a FROM progression_accounts WHERE epoch_id=s.epoch_id AND user_id=s.user_id FOR UPDATE;
 SELECT * INTO s FROM progression_sources WHERE id=p_source FOR UPDATE;
 IF s.last_error='source_hash_conflict' THEN RAISE EXCEPTION 'SOURCE_CONFLICT_REQUIRES_RESOLUTION'; END IF;
 IF s.status IN ('pending','review_required') THEN UPDATE progression_sources SET status='pending',attempts=0,next_attempt_at=now(),last_error=NULL WHERE id=s.id; END IF;
 r:=jsonb_build_object('success',true,'sourceId',s.id,'status',CASE WHEN s.status IN ('pending','review_required') THEN 'pending' ELSE s.status END);
 INSERT INTO progression_mutations(actor_id,request_id,operation,request_hash,response) VALUES(p_actor,p_request_id,'retry',h,r);
 INSERT INTO progression_admin_audit(actor_id,user_id,operation,request_id,reason,data) VALUES(p_actor,s.user_id,'retry',p_request_id,p_reason,r);
 INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,metadata) VALUES(p_actor,'progression_retry','progression',s.id::text,jsonb_build_object('reason',p_reason,'requestId',p_request_id));
 RETURN r;
END $$;
