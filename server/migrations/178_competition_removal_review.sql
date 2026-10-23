-- Removal is an explicit reviewed operation. Match accounting and immutable
-- competition evidence are never rewritten to make an event appear unplayed.
ALTER TABLE seasons ADD COLUMN removed_from_app_at timestamptz;

CREATE TABLE competition_removal_previews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('tournament','season')), entity_id uuid NOT NULL,
 fingerprint text NOT NULL, document jsonb NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes', UNIQUE(actor_id,kind,entity_id)
);
CREATE INDEX competition_removal_preview_expiry ON competition_removal_previews(expires_at);
CREATE TABLE competition_removal_receipts (
 preview_id uuid PRIMARY KEY, actor_id uuid NOT NULL, kind text NOT NULL,
 entity_id uuid NOT NULL, entity_name text NOT NULL, reason text NOT NULL,
 fingerprint text NOT NULL, snapshot jsonb NOT NULL, response jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(kind,entity_id)
);
CREATE TRIGGER competition_removal_receipt_immutable BEFORE UPDATE OR DELETE ON competition_removal_receipts
 FOR EACH ROW EXECUTE FUNCTION season_append_only();

-- These records already carry the complete original identity and before/after
-- evidence. Retain them after removal, rather than cascading away audit history.
ALTER TABLE season_audit DROP CONSTRAINT season_audit_season_id_fkey;
ALTER TABLE season_mutations DROP CONSTRAINT season_mutations_season_id_fkey;
ALTER TABLE tournament_operation_receipts DROP CONSTRAINT tournament_operation_receipts_tournament_id_fkey;

CREATE FUNCTION competition_removal_snapshot(p_kind text,p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r record; result jsonb; rows jsonb; col text;
BEGIN
 IF p_kind='tournament' THEN
  SELECT jsonb_build_object('entity',to_jsonb(t)) INTO result FROM tournaments t WHERE id=p_id;
  col='tournament_id';
 ELSIF p_kind='season' THEN
  SELECT jsonb_build_object('entity',to_jsonb(s)) INTO result FROM seasons s WHERE id=p_id;
  col='season_id';
 ELSE RAISE EXCEPTION 'Unknown competition kind'; END IF;
 IF result IS NULL THEN RAISE EXCEPTION 'Competition not found'; END IF;
 -- Discover new dependent tables too: future features fail closed until their
 -- retention policy is deliberately reviewed below.
 FOR r IN SELECT c.relname,string_agg(format('x.%I=$1',a.attname),' OR ' ORDER BY a.attname) predicate
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
  WHERE n.nspname='public' AND c.relkind='r' AND a.atttypid='uuid'::regtype AND NOT a.attisdropped
  AND (a.attname=col OR EXISTS(SELECT 1 FROM pg_constraint fk WHERE fk.conrelid=c.oid AND fk.contype='f'
    AND fk.confrelid=CASE WHEN p_kind='tournament' THEN 'tournaments'::regclass ELSE 'seasons'::regclass END
    AND cardinality(fk.conkey)=1 AND a.attnum=ANY(fk.conkey)))
  AND c.relname<>CASE WHEN p_kind='tournament' THEN 'tournaments' ELSE 'seasons' END
  GROUP BY c.relname ORDER BY c.relname LOOP
  EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),''[]''::jsonb) FROM public.%I x WHERE %s',r.relname,r.predicate) INTO rows USING p_id;
  result=result||jsonb_build_object(r.relname,rows);
 END LOOP;
 IF p_kind='tournament' THEN
  result=result||jsonb_build_object('active_player_states',coalesce((SELECT jsonb_agg(to_jsonb(st) ORDER BY st.user_id) FROM storage st
    WHERE st.collection='player_state' AND st.key='game_state' AND st.value->>'phase'<>'idle' AND st.value->>'matchId' IS NOT NULL
    AND st.user_id IN(SELECT user_id FROM tournament_participants WHERE tournament_id=p_id AND NOT is_bot)),'[]'::jsonb),
   'accepted_match_results',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.match_id) FROM accepted_match_results a
    WHERE a.input#>>'{state,tournamentId}'=p_id::text OR a.input#>>'{state,tournamentMatchId}' IN(SELECT id::text FROM tournament_matches WHERE tournament_id=p_id)),'[]'::jsonb),
   'progression_sources',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM progression_sources p WHERE p.facts->>'tournamentId'=p_id::text
    OR p.facts->>'tournamentMatchId' IN(SELECT id::text FROM tournament_matches WHERE tournament_id=p_id)),'[]'::jsonb));
 ELSE
  result=result||jsonb_build_object('accepted_match_results',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.match_id) FROM accepted_match_results a
    WHERE a.input#>>'{state,seasonContext,seasonId}'=p_id::text OR a.match_id IN(SELECT match_id FROM season_match_admissions WHERE season_id=p_id)),'[]'::jsonb),
   'progression_sources',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM progression_sources p WHERE p.match_id IN(SELECT match_id FROM season_match_admissions WHERE season_id=p_id)),'[]'::jsonb));
 END IF;
 IF p_kind='season' THEN
  result=result||jsonb_build_object('successors',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM seasons s WHERE predecessor_id=p_id),'[]'::jsonb),
   'series',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM season_series s WHERE p_id IN(first_season_id,last_season_id,pending_season_id)),'[]'::jsonb));
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION competition_removal_impact(p_kind text,p_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE snapshot jsonb; entity jsonb; blockers jsonb='[]'; counts jsonb='{}'; item record; allowed text[]; preserved text[];
 history integer=0; participants integer=0; played boolean=false; state text; mode text='delete';
BEGIN
 snapshot=competition_removal_snapshot(p_kind,p_id);entity=snapshot->'entity';
 IF p_kind='tournament' THEN
  state=entity->>'status';
  allowed=ARRAY['tournament_participants','tournament_matches','tournament_waitlist','tournament_question_snapshots',
   'tournament_qualification_snapshots','tournament_qualifiers','tournament_qualification_outbox','tournament_progression_work',
   'tournament_invitations','tournament_invitation_audit','tournament_operations','tournament_round_windows','tournament_match_dependencies',
   'tournament_staff','tournament_day_checkins','tournament_availability','tournament_operations_outbox'];
  preserved=ARRAY['match_history','tournament_operation_receipts','accepted_match_results','progression_sources'];
  history=jsonb_array_length(coalesce(snapshot->'match_history','[]'));participants=jsonb_array_length(coalesce(snapshot->'tournament_participants','[]'));
  played=history>0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(snapshot->'tournament_matches','[]')) m
   WHERE m->>'status' IN('completed','forfeit') OR (m->>'series_game_count')::integer>0 OR m->>'started_at' IS NOT NULL);
  IF state NOT IN('upcoming','registration','completed','cancelled') THEN blockers=blockers||jsonb_build_array('Cancel this running or paused tournament and let its matches finish closing before deletion.'); END IF;
  IF played AND state NOT IN('completed','cancelled') THEN blockers=blockers||jsonb_build_array('Played tournaments must be completed or cancelled before deletion.'); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(snapshot->'tournament_matches','[]')) m WHERE m->>'status'='in_progress') THEN blockers=blockers||jsonb_build_array('A match is still in progress. Close its runtime before deletion.');END IF;
  -- Cancellation clears the runtime ID before its asynchronous closing result
  -- is accepted. Bot-only games have no human ownership row, so require the
  -- current started attempt's durable completion rather than inferring closure.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(snapshot->'tournament_matches','[]')) m
   WHERE m->>'started_at' IS NOT NULL AND m->>'forfeit_reason'='tournament_cancelled'
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'accepted_match_results') a
     WHERE (a->>'completed')::boolean AND a#>>'{input,state,tournamentMatchId}'=m->>'id'
      AND (a->>'accepted_at')::timestamptz>=(m->>'started_at')::timestamptz))
   THEN blockers=blockers||jsonb_build_array('A started match has no confirmed cancellation result yet. Let runtime recovery finish closing it, then refresh this review.');END IF;
  IF entity#>>'{qualification_rules,source}'='season_final' THEN blockers=blockers||jsonb_build_array('This is a linked season final. Manage its cancellation and results from the season championship.');END IF;
 ELSE
  state=entity->>'lifecycle';
  IF entity->>'removed_from_app_at' IS NOT NULL THEN RAISE EXCEPTION 'Season was already removed from the app';END IF;
  IF state IN('finalized','archived','cancelled') AND (EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(snapshot->'season_rule_revisions','[]')) r WHERE r->>'published_at' IS NOT NULL) OR jsonb_array_length(coalesce(snapshot->'season_match_admissions','[]'))>0) THEN mode='remove_from_app';END IF;
  allowed=ARRAY['season_previews','season_workflow_reviews','season_workflows','season_rule_revisions'];
  preserved=ARRAY['season_audit','season_mutations','accepted_match_results','progression_sources'];
  participants=jsonb_array_length(coalesce(snapshot->'season_entries','[]'));
  history=jsonb_array_length(coalesce(snapshot->'season_match_admissions','[]'));played=history>0;
  IF entity->>'schema_version'<>'1' OR mode='delete' AND state NOT IN('draft','cancelled') THEN blockers=blockers||jsonb_build_array('Only an unpublished draft or an unused cancelled draft can be permanently deleted. Published seasons retain their promised rules and accounting.');END IF;
  IF mode='delete' AND EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(snapshot->'season_rule_revisions','[]')) r WHERE r->>'published_at' IS NOT NULL) THEN blockers=blockers||jsonb_build_array('Published rules are permanent evidence. Cancel, correct the published outcome, or archive this season.');END IF;
  IF mode='remove_from_app' THEN
   preserved=preserved||ARRAY['match_history','season_rule_revisions','season_seed_snapshots','season_entries','season_pair_days',
    'season_match_admissions','season_result_sources','season_rating_ledger','season_opponents','season_board_snapshots','season_cases',
    'season_finalizations','season_outcomes','season_jobs','season_delivery_outbox'];
   IF EXISTS(SELECT 1 FROM season_jobs j WHERE j.season_id=p_id AND j.state<>'complete')
    OR EXISTS(SELECT 1 FROM season_match_admissions WHERE season_id=p_id AND status NOT IN('applied','excluded','cancelled'))
    OR EXISTS(SELECT 1 FROM season_result_sources WHERE season_id=p_id AND status IN('pending','review'))
    OR EXISTS(SELECT 1 FROM season_cases c WHERE c.season_id=p_id AND c.state='open')
    OR EXISTS(SELECT 1 FROM season_delivery_outbox WHERE season_id=p_id AND delivered_at IS NULL)
   THEN blockers=blockers||jsonb_build_array('Resolve pending jobs, match accounting, integrity cases and deliveries before removing this season from the app.');END IF;
  END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'accepted_match_results') a WHERE NOT(a->>'completed')::boolean)
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'progression_sources') p WHERE p->>'status' IN('pending','review_required'))
 THEN blockers=blockers||jsonb_build_array('Accepted game results or progression are still awaiting settlement. Complete their recovery before removing this event.');END IF;
 IF p_kind='tournament' THEN
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'progression_sources') p
   JOIN tournament_matches m ON m.id::text=p#>>'{facts,tournamentMatchId}' AND m.tournament_id=p_id
   WHERE jsonb_typeof(p#>'{facts,tournamentReport}')='object' AND (p#>>'{facts,tournamentReport,ordinal}')::integer>m.series_game_count
    AND coalesce(p#>>'{facts,reason}','completed') NOT IN('all_disconnected','waiting_timeout','insufficient_questions','media_unavailable','terminated',
     'tournament_cancelled','configuration_unavailable','ranked_reset','cancelled'))
   THEN blockers=blockers||jsonb_build_array('An accepted game still has an unapplied tournament report. Reconcile that result before removing its bracket.');END IF;
  IF state='completed' AND (entity->>'progression_eligible')::boolean AND EXISTS(
   SELECT 1 FROM jsonb_array_elements(snapshot->'progression_sources') p WHERE p->>'source_kind'='match_completed'
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot->'progression_sources') completion WHERE completion->>'source_kind'='tournament_completed'
    AND completion->>'user_id'=p->>'user_id' AND completion->>'epoch_id'=p->>'epoch_id'))
   THEN blockers=blockers||jsonb_build_array('Tournament completion rewards have not finished recording. Run progression recovery before deleting this event.');END IF;
 END IF;
 FOR item IN SELECT key,value FROM jsonb_each(snapshot) WHERE key<>'entity' LOOP
  counts=counts||jsonb_build_object(item.key,jsonb_array_length(item.value));
  IF jsonb_array_length(item.value)>0 AND NOT(item.key=ANY(allowed)) AND NOT(item.key=ANY(preserved)) THEN
   blockers=blockers||jsonb_build_array(CASE item.key
    WHEN 'active_player_states' THEN 'An event participant still owns an active game session. Wait for it to finish closing, then refresh this review so late game results are preserved.'
    WHEN 'tournament_reward_claims' THEN 'Tournament reward claims exist. Coins, rewards and placement rating cannot be automatically reversed; retain and reconcile this event.'
    WHEN 'tournament_competition_point_grants' THEN 'Competition points have been granted. Preserve their receipt and reconcile rewards before considering removal.'
    WHEN 'season_championships' THEN 'A linked championship exists. Keep the season and manage the championship from its own workspace.'
    WHEN 'season_rating_ledger' THEN 'Seasonal rating entries are immutable. Use reviewed outcome correction; ordinary skill rating is retained.'
    WHEN 'season_match_admissions' THEN 'Admitted matches are permanent competition evidence. Cancel or archive the season; accepted game facts remain recorded.'
    WHEN 'season_cosmetic_grants' THEN 'Players own season rewards. Deletion must not orphan permanent ownership; use reviewed outcome correction.'
    WHEN 'season_reward_entitlements' THEN 'Reward entitlements exist. Use reviewed outcome correction and retry or reconcile their delivery.'
    WHEN 'tournament_game_attempts' THEN 'Audited game attempts exist. Use tournament result correction and archive; attempt evidence must remain linked.'
    WHEN 'tournament_publications' THEN 'Published standings exist. Correct the publication and reconcile its rewards before archiving.'
    WHEN 'successors' THEN 'Another season uses this season as its predecessor. Resolve the successor dependency first.'
    WHEN 'series' THEN 'A recurring series references this season. Manage its series before removing the season.'
    ELSE replace(item.key,'_',' ')||' contains '||jsonb_array_length(item.value)||' linked records that must be retained. Use cancellation, correction or archive.' END);
  END IF;
 END LOOP;
 RETURN jsonb_build_object('kind',p_kind,'mode',mode,'entityId',p_id,'name',entity->>'name','state',state,'allowed',jsonb_array_length(blockers)=0,
  'played',played,'participants',participants,'retainedMatches',history,'counts',counts,'blockers',blockers,
  'effects',CASE WHEN p_kind='tournament' THEN jsonb_build_array(
   'The tournament, bracket, registrations, invitations and unused scheduling data are permanently removed.',
   'Individual match history, ordinary skill rating, XP and earned achievements remain. Deletion does not refund or reverse rewards.',
   'An immutable copy of the removed event and its dependencies, your reason and existing audit receipts is retained.')
   WHEN mode='remove_from_app' THEN jsonb_build_array('This season is permanently removed from player pages, history and the normal Admin list. Archive would keep it visible in history.',
    'Season identity, published rules, accepted games, rating ledger and audit records are retained. This is removal from the app, not erasure of accounting evidence.',
    'Ordinary skill rating, XP and achievements are unchanged. No rewards are revoked or refunded. The removed season cannot be resumed or edited.')
   ELSE jsonb_build_array('The unpublished season draft and its editable setup are permanently removed.','The original season identity, rule revisions and administrative audit evidence remain in the removal record.') END,
  'fingerprint',season_hash(snapshot));
END $$;

CREATE FUNCTION competition_removal_preview(p_actor uuid,p_kind text,p_id uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE impact jsonb; preview uuid=gen_random_uuid(); expiry timestamptz=clock_timestamp()+interval '10 minutes';
BEGIN
 impact=competition_removal_impact(p_kind,p_id);
 -- Ephemeral review tokens are bounded; immutable removal receipts are never pruned.
 DELETE FROM competition_removal_previews WHERE id IN(SELECT id FROM competition_removal_previews WHERE expires_at<clock_timestamp() ORDER BY expires_at LIMIT 100);
 INSERT INTO competition_removal_previews(id,actor_id,kind,entity_id,fingerprint,document,expires_at)
 VALUES(preview,p_actor,p_kind,p_id,impact->>'fingerprint',impact,expiry)
 ON CONFLICT(actor_id,kind,entity_id) DO UPDATE SET id=excluded.id,fingerprint=excluded.fingerprint,document=excluded.document,expires_at=excluded.expires_at;
 RETURN (impact-'fingerprint')||jsonb_build_object('previewId',preview,'expiresAtMs',season_ms(expiry));
END $$;

-- Unpublished rule revisions are editable draft data. Deletion is allowed only
-- inside the removal transaction after its exact original rows have been sealed.
CREATE OR REPLACE FUNCTION season_rules_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='DELETE' THEN
  IF OLD.published_at IS NULL AND EXISTS(SELECT 1 FROM competition_removal_receipts r
   WHERE r.kind='season' AND r.entity_id=OLD.season_id AND r.snapshot->'season_rule_revisions' @> jsonb_build_array(to_jsonb(OLD))) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'SEASON_IMMUTABLE_RULES';
 END IF;
 IF OLD.published_at IS NOT NULL THEN RAISE EXCEPTION 'SEASON_IMMUTABLE_RULES'; END IF;RETURN NEW;
END $$;

CREATE FUNCTION competition_remove(p_actor uuid,p_preview uuid,p_name text,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE preview competition_removal_previews%ROWTYPE; prior competition_removal_receipts%ROWTYPE;
 impact jsonb; snapshot jsonb; response jsonb; r record; col text; lock_deadline timestamptz=clock_timestamp()+interval '5 seconds'; remaining_ms integer;
BEGIN
 IF p_actor IS NULL OR length(btrim(p_reason)) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'A reason of 5–1000 characters is required'; END IF;
 PERFORM set_config('lock_timeout','2000ms',true);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_preview::text,178));
 SELECT * INTO prior FROM competition_removal_receipts WHERE preview_id=p_preview;
 IF FOUND THEN
  IF prior.actor_id<>p_actor OR prior.entity_name IS DISTINCT FROM p_name OR prior.reason<>btrim(p_reason) THEN RAISE EXCEPTION 'Removal request changed';END IF;
  RETURN prior.response;
 END IF;
 SELECT * INTO preview FROM competition_removal_previews WHERE id=p_preview AND actor_id=p_actor FOR UPDATE;
 IF NOT FOUND OR preview.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Removal preview expired. Review the current impact again.';END IF;
 -- A rare administrative deletion takes brief write locks on related tables.
 -- Existing child updates as well as new FK inserts must be fenced; locking
 -- only the parent would not protect an already present reward or match row.
 col=CASE WHEN preview.kind='tournament' THEN 'tournament_id' ELSE 'season_id' END;
 FOR r IN SELECT DISTINCT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  LEFT JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=col AND NOT a.attisdropped
  WHERE n.nspname='public' AND c.relkind='r' AND (a.atttypid='uuid'::regtype OR c.relname=CASE WHEN preview.kind='tournament' THEN 'tournaments' ELSE 'seasons' END
   OR preview.kind='season' AND c.relname='season_series' OR EXISTS(SELECT 1 FROM pg_constraint fk WHERE fk.conrelid=c.oid AND fk.contype='f' AND fk.confrelid=CASE WHEN preview.kind='tournament' THEN 'tournaments'::regclass ELSE 'seasons'::regclass END) OR c.relname IN('accepted_match_results','progression_sources') OR preview.kind='tournament' AND c.relname='storage') ORDER BY c.relname LOOP
  remaining_ms=floor(extract(epoch FROM(lock_deadline-clock_timestamp()))*1000)::integer;
  IF remaining_ms<=0 THEN RAISE EXCEPTION 'Removal is busy. Retry after current game updates finish.';END IF;
  PERFORM set_config('lock_timeout',least(remaining_ms,2000)::text||'ms',true);
  EXECUTE format('LOCK TABLE public.%I IN SHARE ROW EXCLUSIVE MODE',r.relname);
 END LOOP;
 IF preview.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Removal preview expired. Review the current impact again.';END IF;
 impact=competition_removal_impact(preview.kind,preview.entity_id);
 IF impact->>'fingerprint'<>preview.fingerprint THEN RAISE EXCEPTION 'Competition changed. Review the current removal impact again.'; END IF;
 IF NOT(impact->>'allowed')::boolean THEN RAISE EXCEPTION 'Removal blocked: %',impact->'blockers';END IF;
 IF p_name IS DISTINCT FROM impact->>'name' THEN RAISE EXCEPTION 'Type the exact competition name to confirm';END IF;
 snapshot=competition_removal_snapshot(preview.kind,preview.entity_id);
 response=jsonb_build_object('success',true,'mode',impact->>'mode','kind',preview.kind,'entityId',preview.entity_id,'receiptId',p_preview,'retainedMatches',impact->'retainedMatches');
 INSERT INTO competition_removal_receipts VALUES(p_preview,p_actor,preview.kind,preview.entity_id,p_name,btrim(p_reason),preview.fingerprint,snapshot,response,now());
 INSERT INTO admin_audit_log(admin_id,action_type,target_type,target_id,old_value,new_value,metadata)
 VALUES(p_actor,CASE WHEN impact->>'mode'='remove_from_app' THEN 'competition_remove_from_app' ELSE 'competition_delete' END,preview.kind,preview.entity_id::text,
  jsonb_build_object('name',p_name,'state',impact->>'state','counts',impact->'counts'),response,jsonb_build_object('reason',btrim(p_reason),'removalReceiptId',p_preview,'fingerprint',preview.fingerprint));
 IF preview.kind='tournament' THEN
  UPDATE match_history SET tournament_id=NULL WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_match_dependencies WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_round_windows WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_staff WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_day_checkins WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_availability WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_operations_outbox WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_operations WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_matches WHERE tournament_id=preview.entity_id;
  DELETE FROM tournament_participants WHERE tournament_id=preview.entity_id;
  DELETE FROM tournaments WHERE id=preview.entity_id;
 ELSIF impact->>'mode'='remove_from_app' THEN
  UPDATE seasons SET removed_from_app_at=clock_timestamp(),revision=revision+1 WHERE id=preview.entity_id;
 ELSE
  DELETE FROM season_workflow_reviews WHERE season_id=preview.entity_id;
  DELETE FROM season_previews WHERE season_id=preview.entity_id;
  DELETE FROM season_workflows WHERE season_id=preview.entity_id;
  DELETE FROM season_rule_revisions WHERE season_id=preview.entity_id;
  DELETE FROM seasons WHERE id=preview.entity_id;
 END IF;
 RETURN response;
END $$;

-- Removal is separate from archive: retained evidence is read-only and excluded
-- from normal product entry points. Accounting functions keep their references.
CREATE FUNCTION season_removed_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP='UPDATE' AND OLD.removed_from_app_at IS NOT NULL THEN RAISE EXCEPTION 'This season was removed from the app and is read-only';END IF;
 IF NEW.predecessor_id IS NOT NULL AND EXISTS(SELECT 1 FROM seasons WHERE id=NEW.predecessor_id AND removed_from_app_at IS NOT NULL) THEN RAISE EXCEPTION 'A removed season cannot be used as a predecessor';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_removed_guard BEFORE INSERT OR UPDATE ON seasons FOR EACH ROW EXECUTE FUNCTION season_removed_guard();
CREATE FUNCTION season_require_visible(p_season uuid) RETURNS void LANGUAGE plpgsql STABLE AS $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM seasons WHERE id=p_season AND removed_from_app_at IS NULL) THEN RAISE EXCEPTION 'Season not found';END IF;
END $$;
ALTER FUNCTION season_board(uuid,uuid,uuid,integer,integer,boolean) RENAME TO season_board_before_removal;
CREATE FUNCTION season_board(p_season uuid,p_user uuid,p_snapshot uuid DEFAULT NULL,p_offset integer DEFAULT 0,p_limit integer DEFAULT 30,p_nearby boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 PERFORM season_require_visible(p_season);RETURN season_board_before_removal(p_season,p_user,p_snapshot,p_offset,p_limit,p_nearby);
END $$;
ALTER FUNCTION season_championship_overview(uuid,uuid,boolean) RENAME TO season_championship_overview_before_removal;
CREATE FUNCTION season_championship_overview(p_season uuid,p_user uuid,p_admin boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$ BEGIN
 PERFORM season_require_visible(p_season);RETURN season_championship_overview_before_removal(p_season,p_user,p_admin);
END $$;
ALTER FUNCTION season_admin_detail(uuid) RENAME TO season_admin_detail_before_removal;
CREATE FUNCTION season_admin_detail(p_season uuid) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$ BEGIN
 PERFORM season_require_visible(p_season);RETURN season_admin_detail_before_removal(p_season);
END $$;

CREATE FUNCTION season_removed_child_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF EXISTS(SELECT 1 FROM seasons WHERE id=NEW.season_id AND removed_from_app_at IS NOT NULL) THEN RAISE EXCEPTION 'This season was removed from the app and is read-only';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER season_removed_championship_guard BEFORE INSERT OR UPDATE ON season_championships FOR EACH ROW EXECUTE FUNCTION season_removed_child_guard();
CREATE TRIGGER season_removed_workflow_guard BEFORE INSERT OR UPDATE ON season_workflows FOR EACH ROW EXECUTE FUNCTION season_removed_child_guard();
CREATE TRIGGER season_removed_entitlement_guard BEFORE INSERT OR UPDATE ON season_reward_entitlements FOR EACH ROW EXECUTE FUNCTION season_removed_child_guard();
CREATE TRIGGER season_removed_job_guard BEFORE INSERT OR UPDATE ON season_jobs FOR EACH ROW EXECUTE FUNCTION season_removed_child_guard();

-- Guard direct lifecycle entry points before any child work, including preview simulations.
ALTER FUNCTION season_open_case(uuid,uuid,uuid,bigint,uuid,text,text,jsonb,text) RENAME TO season_open_case_before_removal;
CREATE FUNCTION season_open_case(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_user uuid,p_match text,p_reason text,p_evidence jsonb,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season);END IF;
 RETURN season_open_case_before_removal(p_actor,p_operation,p_season,p_expected,p_user,p_match,p_reason,p_evidence,p_hash);
END $$;
ALTER FUNCTION season_review_case(uuid,uuid,uuid,bigint,uuid,text,text,text) RENAME TO season_review_case_before_removal;
CREATE FUNCTION season_review_case(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_case uuid,p_decision text,p_reason text,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season);END IF;
 RETURN season_review_case_before_removal(p_actor,p_operation,p_season,p_expected,p_case,p_decision,p_reason,p_hash);
END $$;
ALTER FUNCTION season_correction_preview(uuid,bigint,text) RENAME TO season_correction_preview_before_removal;
CREATE FUNCTION season_correction_preview(p_season uuid,p_expected bigint,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season);END IF;
 RETURN season_correction_preview_before_removal(p_season,p_expected,p_reason);
END $$;
ALTER FUNCTION season_operation(uuid,uuid,uuid,bigint,text,jsonb,text) RENAME TO season_operation_before_removal;
CREATE FUNCTION season_operation(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_action text,p_body jsonb,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season);END IF;
 RETURN season_operation_before_removal(p_actor,p_operation,p_season,p_expected,p_action,p_body,p_hash);
END $$;
ALTER FUNCTION season_save_draft(uuid,uuid,uuid,bigint,jsonb,text) RENAME TO season_save_draft_before_removal;
CREATE FUNCTION season_save_draft(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_rules jsonb,p_request_hash text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season);END IF;
 RETURN season_save_draft_before_removal(p_actor,p_operation,p_season,p_expected,p_rules,p_request_hash);
END $$;
ALTER FUNCTION season_publish(uuid,uuid,uuid,bigint,uuid,text) RENAME TO season_publish_before_removal;
CREATE FUNCTION season_publish(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_preview uuid,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season);END IF;
 RETURN season_publish_before_removal(p_actor,p_operation,p_season,p_expected,p_preview,p_hash);
END $$;
ALTER FUNCTION season_championship_mutate(uuid,uuid,uuid,bigint,text,jsonb,text) RENAME TO season_championship_mutate_before_removal;
CREATE FUNCTION season_championship_mutate(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_action text,p_body jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season);END IF;
 RETURN season_championship_mutate_before_removal(p_actor,p_operation,p_season,p_expected,p_action,p_body,p_hash);
END $$;
ALTER FUNCTION season_workflow_review(uuid,uuid,jsonb,text) RENAME TO season_workflow_review_before_removal;
CREATE FUNCTION season_workflow_review(p_actor uuid,p_operation uuid,p_body jsonb,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 IF (p_body->>'seasonId')::uuid IS NOT NULL THEN PERFORM season_require_visible((p_body->>'seasonId')::uuid);END IF;
 RETURN season_workflow_review_before_removal(p_actor,p_operation,p_body,p_hash);
END $$;
ALTER FUNCTION season_workflow_publish(uuid,uuid,uuid,bigint,uuid,text) RENAME TO season_workflow_publish_before_removal;
CREATE FUNCTION season_workflow_publish(p_actor uuid,p_operation uuid,p_season uuid,p_expected bigint,p_review uuid,p_hash text) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 IF p_season IS NOT NULL THEN PERFORM season_require_visible(p_season);END IF;
 RETURN season_workflow_publish_before_removal(p_actor,p_operation,p_season,p_expected,p_review,p_hash);
END $$;
CREATE TRIGGER season_removed_child_guard BEFORE INSERT OR UPDATE ON season_cases FOR EACH ROW EXECUTE FUNCTION season_removed_child_guard();
CREATE TRIGGER season_removed_child_guard BEFORE INSERT OR UPDATE ON season_previews FOR EACH ROW EXECUTE FUNCTION season_removed_child_guard();
CREATE TRIGGER season_removed_child_guard BEFORE INSERT OR UPDATE ON season_rule_revisions FOR EACH ROW EXECUTE FUNCTION season_removed_child_guard();
CREATE TRIGGER season_removed_child_guard BEFORE INSERT OR UPDATE ON season_workflow_reviews FOR EACH ROW EXECUTE FUNCTION season_removed_child_guard();
