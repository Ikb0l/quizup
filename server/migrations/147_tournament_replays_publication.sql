CREATE FUNCTION tournament_replay_impact(p_event uuid,p_match uuid,p_scope text,p_start timestamptz DEFAULT NULL,p_end timestamptz DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE m tournament_matches%ROWTYPE; o tournament_operations%ROWTYPE; affected uuid[]; body jsonb; allowed boolean=true; issue text; calendar jsonb; e tournaments%ROWTYPE; available integer; required integer; category_size integer; used integer; cost integer; content jsonb;
BEGIN
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=p_match AND tournament_id=p_event;
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=p_event AND enabled;
 IF p_scope NOT IN('recover','last_game','series','cascade') THEN RAISE EXCEPTION 'Unknown replay scope'; END IF;
 WITH RECURSIVE descendants(id) AS (SELECT p_match UNION SELECT d.target_id FROM tournament_match_dependencies d JOIN descendants a ON a.id=d.source_id)
 SELECT array_agg(id ORDER BY id) INTO affected FROM descendants;
 IF p_scope='recover' THEN
  affected=ARRAY[p_match];
  IF m.status NOT IN('in_progress','ready','tiebreak_pending') THEN allowed=false; issue='Only an unfinished attempt can be recovered'; END IF;
 ELSIF p_scope='last_game' AND NOT EXISTS(SELECT 1 FROM tournament_game_attempts a WHERE a.match_id=p_match AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id)) THEN
  allowed=false; issue='No immutable accepted game is available to replay';
 END IF;
 IF p_scope IN('last_game','series') AND EXISTS(SELECT 1 FROM tournament_matches WHERE id=ANY(affected) AND id<>p_match AND (status='in_progress' OR series_game_count>0)) THEN
  allowed=false; issue='A later match has started; choose the downstream correction scope';
 END IF;
 IF m.player1_participant_id IS NULL OR m.player2_participant_id IS NULL THEN allowed=false;issue='A replay requires both assigned participants'; END IF;
 IF EXISTS(SELECT 1 FROM tournaments WHERE id=p_event AND status NOT IN('in_progress','paused','completed')) THEN allowed=false;issue='Tournament is not running or completed'; END IF;
 SELECT * INTO e FROM tournaments WHERE id=p_event;
 SELECT count(*) INTO used FROM tournament_attempt_supersessions s JOIN tournament_game_attempts a ON a.id=s.attempt_id WHERE a.match_id=p_match;
 SELECT used+count(*) INTO used FROM tournament_operation_receipts WHERE tournament_id=p_event AND action='replay' AND before_data->>'matchId'=p_match::text AND before_data->>'scope'='recover';
 cost=CASE WHEN p_scope IN('recover','last_game') THEN 1 ELSE greatest(1,(SELECT count(*)::integer FROM tournament_game_attempts a WHERE a.match_id=p_match AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id))) END;
 IF EXISTS(SELECT 1 FROM tournament_participants WHERE id IN(m.player1_participant_id,m.player2_participant_id) AND status IN('disqualified','forfeited')) THEN
  allowed=false;issue='A removed participant cannot replay; their departure remains in force';
 END IF;
 required=(e.question_count+CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END)*CASE WHEN p_scope IN('series','cascade') THEN m.best_of ELSE greatest(1,m.best_of-m.series_wins_player1-m.series_wins_player2+CASE WHEN p_scope='last_game' THEN 1 ELSE 0 END) END;
 IF e.content_frozen_at IS NOT NULL THEN
  SELECT count(DISTINCT question_selection_key(q.content)) INTO available FROM tournament_question_snapshots q
   WHERE q.tournament_id=p_event AND NOT EXISTS(SELECT 1 FROM tournament_question_exposures x JOIN tournament_participants p ON p.user_id=x.user_id AND p.tournament_id=x.tournament_id
    WHERE x.tournament_id=p_event AND p.id IN(m.player1_participant_id,m.player2_participant_id) AND x.selection_key=question_selection_key(q.content));
  SELECT coalesce(max(n),0) INTO category_size FROM(SELECT count(DISTINCT question_selection_key(q.content)) n FROM tournament_question_snapshots q
   WHERE q.tournament_id=p_event AND NOT EXISTS(SELECT 1 FROM tournament_question_exposures x JOIN tournament_participants p ON p.user_id=x.user_id AND p.tournament_id=x.tournament_id
    WHERE x.tournament_id=p_event AND p.id IN(m.player1_participant_id,m.player2_participant_id) AND x.selection_key=question_selection_key(q.content)) GROUP BY q.category) sizes;
  IF available<required OR category_size<e.question_count+(CASE WHEN e.overtime_enabled THEN 15 ELSE 0 END) THEN allowed=false;issue='The frozen question bank cannot cover fresh games for both players. Review content availability before replaying.'; END IF;
 END IF;
 IF p_start IS NOT NULL OR p_end IS NOT NULL THEN
  calendar=tournament_operations_replay_calendar(p_event,p_match,affected,p_start,p_end);
 END IF;
 content=jsonb_build_object('freshQuestions',available,'requiredQuestions',required,'frozen',e.content_frozen_at IS NOT NULL);
 body=jsonb_build_object('tournamentId',p_event,'matchId',p_match,'scope',p_scope,'revision',o.revision,'allowed',allowed,'issue',issue,
  'publicationVersion',o.publication_version,'schedule',calendar,'content',content,
  'replayReserve',jsonb_build_object('reserved',(o.policy->>'replayBudget')::integer,'used',used,'requested',cost,'exceeded',used+cost>(o.policy->>'replayBudget')::integer),
  'matches',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'revision',operations_revision,'status',status,'roundNumber',round_number,'bracketType',bracket_type,
   'matchNumber',match_number,'runtimeId',nakama_match_id,'ordinal',series_game_count,'generation',attempt_generation,
   'player1ParticipantId',player1_participant_id,'player2ParticipantId',player2_participant_id,'wins1',series_wins_player1,'wins2',series_wins_player2) ORDER BY bracket_type,round_number,match_number) FROM tournament_matches WHERE id=ANY(affected)),'[]'),
  'participants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'status',status,'score',total_score,'played',matches_played,'won',matches_won,'placement',final_placement) ORDER BY id) FROM tournament_participants WHERE tournament_id=p_event),'[]'),
  'attempts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'matchId',a.match_id,'ordinal',a.ordinal) ORDER BY a.match_id,a.ordinal) FROM tournament_game_attempts a WHERE a.match_id=ANY(affected) AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id)),'[]'),
  'rewardClaims',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM tournament_reward_claims c WHERE c.tournament_id=p_event),'[]'));
 RETURN body||jsonb_build_object('impactHash',encode(digest(body::text,'sha256'),'hex'));
END $$;

-- Rebuild bracket accounting from the baseline and the surviving game receipts.
-- Match facts and normal match progression are never rewritten or re-granted.
CREATE FUNCTION tournament_operations_recount(p_event uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p tournament_participants%ROWTYPE; base jsonb; played integer; won integer; points integer; losses integer; e tournaments%ROWTYPE; last_loss tournament_matches%ROWTYPE; eliminated boolean;
BEGIN
 SELECT * INTO STRICT e FROM tournaments WHERE id=p_event;
 FOR p IN SELECT * FROM tournament_participants WHERE tournament_id=p_event ORDER BY id FOR UPDATE LOOP
  SELECT data INTO base FROM tournament_participant_baselines WHERE participant_id=p.id;
  IF base IS NULL THEN RAISE EXCEPTION 'Participant baseline missing; correction cannot be safely reconstructed'; END IF;
  SELECT count(*) FILTER(WHERE a.after_match->>'status' IN('completed','forfeit')),
   count(*) FILTER(WHERE a.after_match->>'status' IN('completed','forfeit') AND a.after_match->>'winner_participant_id'=p.id::text),
   coalesce(sum(CASE WHEN a.after_match->>'status'='tiebreak_pending' THEN 0 WHEN a.after_match->>'player1_participant_id'=p.id::text THEN (a.after_match->>'player1_score')::integer ELSE (a.after_match->>'player2_score')::integer END),0)
  INTO played,won,points FROM tournament_game_attempts a WHERE a.tournament_id=p_event
   AND p.id::text IN(a.after_match->>'player1_participant_id',a.after_match->>'player2_participant_id')
   AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id);
  SELECT count(*) INTO losses FROM tournament_matches WHERE tournament_id=p_event AND status IN('completed','forfeit')
   AND p.id IN(player1_participant_id,player2_participant_id) AND winner_participant_id<>p.id;
  SELECT * INTO last_loss FROM tournament_matches WHERE tournament_id=p_event AND status IN('completed','forfeit')
   AND p.id IN(player1_participant_id,player2_participant_id) AND winner_participant_id<>p.id ORDER BY completed_at DESC NULLS LAST,id LIMIT 1;
  eliminated=losses>=CASE WHEN e.format='double_elimination' THEN 2 ELSE 1 END
   OR(e.format='double_elimination' AND(last_loss.bracket_type='losers' OR(last_loss.bracket_type='grand_final' AND NOT(e.grand_final_reset AND last_loss.match_number=1 AND losses=1))));
  UPDATE tournament_participants SET total_score=coalesce((base->>'total_score')::integer,0)+points,
   matches_played=coalesce((base->>'matches_played')::integer,0)+played,matches_won=coalesce((base->>'matches_won')::integer,0)+won,
   losses_count=CASE WHEN e.format='double_elimination' THEN coalesce((base->>'losses_count')::integer,0)+losses ELSE coalesce((base->>'losses_count')::integer,0) END,
   status=CASE WHEN status IN('disqualified','forfeited') THEN status WHEN eliminated THEN 'eliminated' ELSE 'active' END,
   bracket_position=CASE WHEN e.format='double_elimination' AND losses>0 THEN 'losers' ELSE coalesce(base->>'bracket_position','winners') END,
   eliminated_at=CASE WHEN eliminated THEN last_loss.completed_at END,
   elimination_round=CASE WHEN eliminated THEN
    CASE WHEN last_loss.bracket_type='grand_final' THEN greatest(0,(e.total_rounds-1)*2)+last_loss.match_number ELSE last_loss.round_number END END,
   final_placement=NULL WHERE id=p.id;
 END LOOP;
END $$;

-- Admission to finalization and the status transition share the same event
-- lock, so a concurrent appeal cannot arrive between review and publication.
ALTER FUNCTION begin_tournament_finalization(uuid,uuid) RENAME TO begin_tournament_finalization_unmanaged;
CREATE FUNCTION begin_tournament_finalization(p_tournament uuid,p_winner uuid) RETURNS TABLE(winner_id uuid) LANGUAGE plpgsql AS $$
BEGIN
 IF NOT tournament_operations_prepare_publication(p_tournament,p_winner) THEN RETURN; END IF;
 RETURN QUERY SELECT * FROM begin_tournament_finalization_unmanaged(p_tournament,p_winner);
END $$;

CREATE FUNCTION tournament_operations_replay(p_actor uuid,p_telegram bigint,p_super boolean,p_request jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; o tournament_operations%ROWTYPE; m tournament_matches%ROWTYPE; attempt_row tournament_game_attempts%ROWTYPE;
 receipt tournament_operation_receipts%ROWTYPE; event uuid=(p_request->>'tournamentId')::uuid; op uuid=(p_request->>'operationId')::uuid;
 d jsonb=p_request->'data'; reason text=btrim(p_request->>'reason'); scope text=d->>'scope'; impact jsonb; affected uuid[]; ids uuid[]; runtimes jsonb; response jsonb; starts timestamptz; ends timestamptz; restore jsonb; item jsonb;
BEGIN
 IF op IS NULL OR event IS NULL OR length(reason) NOT BETWEEN 5 AND 1000 OR reason IS NULL THEN RAISE EXCEPTION 'Operation identity and correction reason required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tournament_operation:'||op::text,0));
 SELECT * INTO receipt FROM tournament_operation_receipts WHERE operation_id=op;
 IF FOUND THEN IF receipt.actor_id<>p_actor OR receipt.request_hash<>p_hash THEN RAISE EXCEPTION 'Operation ID reused'; END IF; RETURN receipt.response; END IF;
 SELECT * INTO STRICT e FROM tournaments WHERE id=event FOR UPDATE;
 PERFORM tournament_operations_authorize(event,p_actor,p_telegram,p_super,'replay');
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=event AND enabled FOR UPDATE;
 IF o.revision IS DISTINCT FROM (p_request->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'Tournament changed; preview again'; END IF;
 PERFORM 1 FROM tournament_matches WHERE tournament_id=event ORDER BY id FOR UPDATE;
 starts=(d->>'opensAt')::timestamptz;ends=(d->>'closesAt')::timestamptz;
 impact=tournament_replay_impact(event,(d->>'matchId')::uuid,scope,starts,ends);
 IF NOT (impact->>'allowed')::boolean THEN RAISE EXCEPTION '%',impact->>'issue'; END IF;
 IF (impact#>>'{replayReserve,exceeded}')::boolean AND NOT coalesce((d->>'acknowledgeReserve')::boolean,false) THEN RAISE EXCEPTION 'Replay exceeds reserved extra games; explicitly acknowledge the reviewed content and calendar'; END IF;
 IF impact->>'impactHash' IS DISTINCT FROM d->>'impactHash' THEN RAISE EXCEPTION 'Replay impact changed; preview again'; END IF;
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=(d->>'matchId')::uuid;
 starts=(d->>'opensAt')::timestamptz;ends=(d->>'closesAt')::timestamptz;
 IF starts IS NULL OR ends IS NULL OR starts<now() OR ends-starts<make_interval(mins=>(o.policy->>'windowMinutes')::integer) THEN RAISE EXCEPTION 'A replay needs a future window long enough for the published games'; END IF;
 SELECT array_agg((value->>'id')::uuid) INTO affected FROM jsonb_array_elements(impact->'matches');
 SELECT coalesce(jsonb_agg(nakama_match_id),'[]') INTO runtimes FROM tournament_matches WHERE id=ANY(affected) AND nakama_match_id IS NOT NULL;
 IF scope='last_game' THEN
  SELECT a.* INTO STRICT attempt_row FROM tournament_game_attempts a WHERE a.match_id=m.id AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id) ORDER BY a.ordinal DESC LIMIT 1;
  ids=ARRAY[attempt_row.id]; restore=attempt_row.before_match;
 ELSIF scope<>'recover' THEN
  SELECT array_agg(a.id) INTO ids FROM tournament_game_attempts a WHERE a.match_id=ANY(affected) AND NOT EXISTS(SELECT 1 FROM tournament_attempt_supersessions s WHERE s.attempt_id=a.id);
  restore=jsonb_build_object('series_wins_player1',0,'series_wins_player2',0);
 ELSE restore=to_jsonb(m); END IF;
 INSERT INTO tournament_attempt_supersessions(attempt_id,operation_id,actor_id,reason) SELECT unnest(ids),op,p_actor,reason;
 -- Runtime identities are removed in the same transaction as supersession.
 -- Late callbacks from any old runtime fail the normal acceptance predicate.
 UPDATE tournament_matches SET status='pending',player1_participant_id=NULL,player2_participant_id=NULL,winner_participant_id=NULL,
  player1_score=NULL,player2_score=NULL,series_wins_player1=0,series_wins_player2=0,nakama_match_id=NULL,
  ready_player1=false,ready_player2=false,ready_at=NULL,started_at=NULL,completed_at=NULL,spectator_count=0,
  attempt_generation=attempt_generation+1,appeal_until=NULL,operations_hold=NULL,window_opens_at=NULL,window_closes_at=NULL WHERE id=ANY(affected) AND id<>m.id;
 UPDATE tournament_matches SET status='ready',winner_participant_id=NULL,player1_score=(restore->>'player1_score')::integer,player2_score=(restore->>'player2_score')::integer,
  series_wins_player1=coalesce((restore->>'series_wins_player1')::integer,0),series_wins_player2=coalesce((restore->>'series_wins_player2')::integer,0),
  nakama_match_id=NULL,ready_player1=false,ready_player2=false,ready_at=starts,started_at=NULL,completed_at=NULL,spectator_count=0,
  attempt_generation=attempt_generation+1,appeal_until=NULL,operations_hold=NULL,window_opens_at=starts,window_closes_at=ends WHERE id=m.id;
 FOR item IN SELECT value FROM jsonb_array_elements(impact#>'{schedule,windows}') LOOP
  UPDATE tournament_round_windows SET opens_at=(item->>'opensAt')::timestamptz,closes_at=(item->>'closesAt')::timestamptz,
   checkin_at=(item->>'opensAt')::timestamptz-make_interval(mins=>(o.policy->>'checkinMinutes')::integer),revision=revision+1 WHERE id=(item->>'id')::uuid;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(impact#>'{schedule,matches}') LOOP
  UPDATE tournament_matches SET window_opens_at=(item->>'opensAt')::timestamptz,window_closes_at=(item->>'closesAt')::timestamptz,
   ready_at=CASE WHEN status='ready' THEN (item->>'opensAt')::timestamptz ELSE NULL END,ready_player1=false,ready_player2=false WHERE id=(item->>'id')::uuid;
 END LOOP;
 PERFORM tournament_operations_recount(event);
 UPDATE tournaments SET status=CASE WHEN status='completed' THEN 'in_progress' ELSE status END,winner_id=NULL,current_round=least(current_round,m.round_number),
  finalization_completed_at=NULL,finalization_attempted_at=NULL,updated_at=now() WHERE id=event;
 UPDATE tournament_operations SET revision=revision+1,publication_state=CASE WHEN publication_version>0 THEN 'correcting' ELSE 'playing' END,
  provisional_winner=NULL,publication_authorized=false,publication_due_at=NULL,archived_at=NULL,updated_at=now() WHERE tournament_id=event;
 UPDATE tournament_operations_outbox SET cancelled_at=now() WHERE tournament_id=event AND cancelled_at IS NULL;
 PERFORM tournament_operations_notice(event,op::text,'replay',jsonb_build_object('reason',reason,'scope',scope,'matchId',m.id,'opensAt',starts,'closesAt',ends));
 response=jsonb_build_object('success',true,'tournamentId',event,'operationId',op,'revision',(SELECT revision FROM tournament_operations WHERE tournament_id=event),'runtimeIds',runtimes,'affectedMatches',cardinality(affected),'supersededGames',coalesce(cardinality(ids),0),'rewardReviewRequired',o.publication_version>0);
 INSERT INTO tournament_operation_receipts VALUES(op,event,p_actor,'replay',p_hash,reason,impact,response,now());
 RETURN response;
END $$;

-- A manual adjudication is a bracket ruling; it never creates a normal match,
-- normal XP/rating grant, or fabricated answer history.
CREATE FUNCTION tournament_operations_adjudicate(p_actor uuid,p_telegram bigint,p_super boolean,p_request jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE e tournaments%ROWTYPE; o tournament_operations%ROWTYPE; m tournament_matches%ROWTYPE; receipt tournament_operation_receipts%ROWTYPE;
 event uuid=(p_request->>'tournamentId')::uuid; op uuid=(p_request->>'operationId')::uuid; d jsonb=p_request->'data'; reason text=btrim(p_request->>'reason');
 winner uuid; loser uuid; wins integer; response jsonb;
BEGIN
 IF op IS NULL OR event IS NULL OR reason IS NULL OR length(reason) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Operation identity and ruling reason required'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('tournament_operation:'||op::text,0));
 SELECT * INTO receipt FROM tournament_operation_receipts WHERE operation_id=op;
 IF FOUND THEN IF receipt.actor_id<>p_actor OR receipt.request_hash<>p_hash THEN RAISE EXCEPTION 'Operation ID reused'; END IF; RETURN receipt.response; END IF;
 SELECT * INTO STRICT e FROM tournaments WHERE id=event FOR UPDATE;
 PERFORM tournament_operations_authorize(event,p_actor,p_telegram,p_super,'adjudicate');
 SELECT * INTO STRICT o FROM tournament_operations WHERE tournament_id=event AND enabled FOR UPDATE;
 IF o.revision IS DISTINCT FROM (p_request->>'expectedRevision')::bigint THEN RAISE EXCEPTION 'Tournament changed; refresh and review again'; END IF;
 SELECT * INTO STRICT m FROM tournament_matches WHERE id=(d->>'matchId')::uuid AND tournament_id=event FOR UPDATE;
 IF e.status NOT IN('in_progress','paused') OR m.status NOT IN('ready','tiebreak_pending') THEN RAISE EXCEPTION 'Recover active attempts or replay resolved matches before adjudicating'; END IF;
 IF (d->>'winnerSlot')::integer NOT IN(1,2) OR d->>'winnerSlot' IS NULL THEN RAISE EXCEPTION 'Choose a winner slot'; END IF;
 winner=CASE WHEN(d->>'winnerSlot')::integer=1 THEN m.player1_participant_id ELSE m.player2_participant_id END;
 loser=CASE WHEN(d->>'winnerSlot')::integer=1 THEN m.player2_participant_id ELSE m.player1_participant_id END;
 IF winner IS NULL OR loser IS NULL OR EXISTS(SELECT 1 FROM tournament_participants WHERE id=winner AND status IN('disqualified','forfeited')) THEN RAISE EXCEPTION 'Choose an eligible assigned participant'; END IF;
 IF coalesce((d->>'player1Score')::integer,0) NOT BETWEEN 0 AND 1000000 OR coalesce((d->>'player2Score')::integer,0) NOT BETWEEN 0 AND 1000000 THEN RAISE EXCEPTION 'Invalid ruling score'; END IF;
 wins=ceil(m.best_of/2.0);
 UPDATE tournament_matches SET status='completed',winner_participant_id=winner,series_game_count=series_game_count+1,
  series_wins_player1=CASE WHEN winner=m.player1_participant_id THEN wins ELSE series_wins_player1 END,
  series_wins_player2=CASE WHEN winner=m.player2_participant_id THEN wins ELSE series_wins_player2 END,
  player1_score=coalesce((d->>'player1Score')::integer,0),player2_score=coalesce((d->>'player2Score')::integer,0),
  completed_at=now(),nakama_match_id=NULL,ready_player1=false,ready_player2=false,operations_hold=NULL WHERE id=m.id;
 PERFORM tournament_operations_recount(event);
 UPDATE tournament_operations SET revision=revision+1,updated_at=now() WHERE tournament_id=event;
 PERFORM tournament_operations_notice(event,op::text,'adjudicate',jsonb_build_object('reason',reason,'winnerSlot',d->'winnerSlot'),m.id);
 response=jsonb_build_object('success',true,'tournamentId',event,'revision',(SELECT revision FROM tournament_operations WHERE tournament_id=event),'operationId',op);
 INSERT INTO tournament_operation_receipts VALUES(op,event,p_actor,'adjudicate',p_hash,reason,to_jsonb(m),response,now());
 RETURN response;
END $$;

CREATE FUNCTION tournament_operations_prepare_publication(p_event uuid,p_winner uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE o tournament_operations%ROWTYPE; waiting boolean; deadline timestamptz;
BEGIN
 PERFORM 1 FROM tournaments WHERE id=p_event FOR UPDATE;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=p_event FOR UPDATE;
 IF NOT FOUND OR NOT o.enabled THEN RETURN true; END IF;
 IF o.publication_state='published' THEN RETURN true; END IF;
 SELECT max(appeal_until) INTO deadline FROM tournament_matches WHERE tournament_id=p_event;
 IF o.publication_state IN('playing','correcting') OR o.provisional_winner IS DISTINCT FROM p_winner THEN
  UPDATE tournament_operations SET publication_state='provisional',provisional_winner=p_winner,
   publication_due_at=greatest(now(),deadline),revision=revision+1 WHERE tournament_id=p_event;
 END IF;
 waiting=o.held_reason IS NOT NULL OR o.outage_at IS NOT NULL OR deadline>now()
  OR EXISTS(SELECT 1 FROM tournament_cases WHERE tournament_id=p_event AND status='open');
 IF waiting OR(o.policy->>'publication'='manual' AND NOT o.publication_authorized) THEN RETURN false; END IF;
 RETURN true;
END $$;

CREATE FUNCTION tournament_placement_reward(p_rewards jsonb,p_place integer) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT coalesce(p_rewards->CASE WHEN p_place=1 THEN '1st' WHEN p_place=2 THEN '2nd' WHEN p_place=3 THEN '3rd' WHEN p_place<=8 THEN 'top8' ELSE 'participant' END,'{}'::jsonb)
$$;

CREATE FUNCTION tournament_operations_publish_snapshot(p_event uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE o tournament_operations%ROWTYPE; e tournaments%ROWTYPE; standings jsonb; previous jsonb;
BEGIN
 SELECT * INTO STRICT e FROM tournaments WHERE id=p_event FOR UPDATE;
 SELECT * INTO o FROM tournament_operations WHERE tournament_id=p_event FOR UPDATE;
 IF NOT FOUND OR NOT o.enabled OR o.publication_state='published' THEN RETURN; END IF;
 IF e.status<>'completed' THEN RAISE EXCEPTION 'Complete bracket finalization before publishing'; END IF;
 WITH ranked AS (
  SELECT p.*,count(*) FILTER(WHERE NOT coalesce(is_bot,false) AND status NOT IN('forfeited','disqualified'))
   OVER(ORDER BY final_placement,id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)::integer human_place
  FROM tournament_participants p WHERE p.tournament_id=p_event
 ), planned AS (
  SELECT p.*,CASE WHEN coalesce(p.is_bot,false) OR p.status='disqualified' OR p.user_id IS NULL OR p.final_placement IS NULL THEN '{}'::jsonb
   WHEN p.status='forfeited' THEN coalesce(e.rewards->'participant','{}') ELSE tournament_placement_reward(e.rewards,p.human_place) END award,
   coalesce(e.frozen_bot_policy,(SELECT config_value FROM game_config WHERE config_key='bot_tournament_default_policy'),'{}')||coalesce(CASE WHEN e.frozen_bot_policy IS NULL THEN e.bot_policy ELSE '{}'::jsonb END,'{}') bot_rules
  FROM ranked p
 ), final AS (
  SELECT p.*,jsonb_strip_nulls(jsonb_build_object(
   'coins',CASE WHEN (award->>'coins')::numeric>0 THEN nullif(floor((award->>'coins')::numeric * CASE WHEN bot_influenced THEN coalesce((bot_rules->>'rewardCoinMultiplier')::numeric,1) ELSE 1 END),0) END,
   'badge',nullif(btrim(award->>'badge'),''),
   'competition_points',CASE WHEN (award->>'competition_points')::numeric>0 THEN (award->>'competition_points')::integer END,
   'mmr_bonus',CASE WHEN (award->>'mmr_bonus')::numeric>0 AND NOT(bot_influenced AND coalesce((bot_rules->>'skipMmrBonusWhenBotInfluenced')::boolean,true)) THEN (award->>'mmr_bonus')::integer END)) expected_reward
  FROM planned p
 ) SELECT coalesce(jsonb_agg(jsonb_build_object('participantId',p.id,'userId',p.user_id,'name',coalesce(u.display_name,u.username),
  'placement',p.final_placement,'humanPlacement',p.human_place,'score',p.total_score,'wins',p.matches_won,'status',p.status,'reward',p.expected_reward,
  'tournamentAchievementFacts',jsonb_build_object('eligible',e.progression_eligible,'champion',e.progression_eligible AND p.status='winner'),
  'rewardReceipts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'key',c.reward_key,'type',c.reward_type,'status',c.grant_status,'grantedAt',c.granted_at) ORDER BY c.id) FROM tournament_reward_claims c WHERE c.tournament_id=p_event AND c.user_id=p.user_id),'[]')
  ) ORDER BY p.final_placement,p.id),'[]') INTO standings FROM final p LEFT JOIN users u ON u.id=p.user_id;
 SELECT v.standings INTO previous FROM tournament_publications v WHERE tournament_id=p_event AND version=o.publication_version;
 INSERT INTO tournament_publications(tournament_id,version,standings,reason) VALUES(p_event,o.publication_version+1,standings,
  CASE WHEN o.publication_version=0 THEN 'Final standings' ELSE 'Corrected standings after reviewed replay' END);
 IF previous IS NOT NULL THEN
  INSERT INTO tournament_reward_adjustments(tournament_id,publication_version,user_id,previous_reward,corrected_reward)
  SELECT p_event,o.publication_version+1,(next->>'userId')::uuid,
   jsonb_build_object('placementReward',prior->'reward','achievementFacts',prior->'tournamentAchievementFacts','receipts',prior->'rewardReceipts'),
   jsonb_build_object('placementReward',next->'reward','achievementFacts',next->'tournamentAchievementFacts')
  FROM jsonb_array_elements(standings) next JOIN jsonb_array_elements(previous) prior ON prior->>'userId'=next->>'userId'
  WHERE next->>'userId' IS NOT NULL AND(next->'reward' IS DISTINCT FROM prior->'reward' OR next->'tournamentAchievementFacts' IS DISTINCT FROM prior->'tournamentAchievementFacts');
 END IF;
 UPDATE tournament_operations SET publication_state='published',publication_version=publication_version+1,publication_authorized=false,revision=revision+1 WHERE tournament_id=p_event;
 PERFORM tournament_operations_notice(p_event,'publication:'||(o.publication_version+1)::text,'publication',jsonb_build_object('version',o.publication_version+1,'corrected',o.publication_version>0));
END $$;
