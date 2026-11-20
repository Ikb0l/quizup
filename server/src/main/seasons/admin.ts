import { readSchemaReadiness } from '../schema-readiness';
import { createDefaultSeasonRules, SeasonRules, seasonSeedRating, validateSeasonRules } from '../../shared/seasons';
import { requireAdminCapability } from '../admin';
import { seasonId, seasonJson, seasonLimit, seasonReason, seasonRequest, seasonRevision, seasonRows, seasonSql } from './db';
import { enrichSeasonRows, seasonRewardRows } from './queries';
function auth(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,cap:string):string {requireAdminCapability(ctx,nk,logger,cap);if(!ctx.userId)throw new Error('Authentication required');return ctx.userId;}
function hash(nk:nkruntime.Nakama,r:any):string{function canonical(v:any):any{if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object'){var next:any={};Object.keys(v).sort().forEach(function(k){if(v[k]!==undefined)next[k]=canonical(v[k]);});return next;}return v;}return nk.sha256Hash(JSON.stringify(canonical(r)));}
function result(nk:nkruntime.Nakama,sid:string):string {return JSON.stringify(seasonSql(nk,'SELECT season_admin_detail($1::uuid)::text AS result',[sid]));}
function mutationResult(nk:nkruntime.Nakama,sid:string,operationId:string):string {var rows=seasonRows(nk.sqlQuery("SELECT (result->'response')::text AS response FROM season_mutations WHERE operation_id=$1::uuid",[operationId]));return rows.length&&rows[0].response?JSON.stringify(seasonJson(rows[0].response)):result(nk,sid);}
function validate(nk:nkruntime.Nakama,r:SeasonRules,sid:string):any {
  var pure=validateSeasonRules(r);var v=seasonSql(nk,'SELECT season_validation($1::jsonb,$2::uuid)::text AS result',[JSON.stringify(r),sid]);
  v.issues=pure.concat(v.issues);v.valid=v.valid&&!pure.some(function(i){return i.severity==='blocking';});return v;
}
export function rpcAdminListSeasonsV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.view');var r=seasonRequest(payload,['states','cursor','limit','search']);var limit=seasonLimit(r.limit),cursor=r.cursor?Number(r.cursor):2147483647;
  if(!Number.isSafeInteger(cursor)||cursor<1)throw new Error('Invalid season cursor');
  if(r.states!==undefined&&(!Array.isArray(r.states)||r.states.some(function(s:any){return ['draft','scheduled','active','settling','finalized','archived','cancelled'].indexOf(s)<0;})))throw new Error('Invalid lifecycle filter');
  if(r.search!==undefined&&(typeof r.search!=='string'||r.search.length>100))throw new Error('Invalid season search');
  var rows=seasonRows(nk.sqlQuery(`SELECT season_number,season_summary(id)::text AS summary FROM seasons s WHERE schema_version=1 AND removed_from_app_at IS NULL AND season_number<$1
    AND ($2::text[] IS NULL OR lifecycle=ANY($2::text[])) AND($4='' OR name ILIKE '%'||$4||'%' OR season_rules(id)#>>'{name,uz}' ILIKE '%'||$4||'%' OR season_number::text=$4 OR lifecycle ILIKE '%'||$4||'%')
    ORDER BY season_number DESC LIMIT $3`,[cursor,r.states||null,limit+1,r.search||'']));
  return JSON.stringify({schemaVersion:1,seasons:rows.slice(0,limit).map(function(row){return seasonJson(row.summary);}),nextCursor:rows.length>limit?String(rows[limit-1].season_number):null,serverNowMs:Date.now()});
}
export function rpcAdminGetSeasonV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.view');var r=seasonRequest(payload,['seasonId']);return result(nk,seasonId(r.seasonId));
}
export function rpcAdminSaveSeasonV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.edit_drafts'),r=seasonRequest(payload,['operationId','seasonId','expectedRevision','rules','duplicateFromId']);
  var rules:SeasonRules=r.rules;
  if(r.duplicateFromId){var original:SeasonRules=seasonSql(nk,'SELECT season_rules($1::uuid)::text AS result',[seasonId(r.duplicateFromId)]);if(!rules){rules=JSON.parse(JSON.stringify(original));var defaults=createDefaultSeasonRules();var duration=rules.endsAtMs-rules.startsAtMs;rules.startsAtMs=defaults.startsAtMs;rules.endsAtMs=defaults.startsAtMs+duration;rules.predecessorId=null;}}
  var issues=validateSeasonRules(rules);if(issues.some(function(i){return i.severity==='blocking';}))throw new Error('Invalid season rules: '+JSON.stringify(issues));
  var rows=seasonRows(nk.sqlQuery('SELECT season_save_draft($1::uuid,$2::uuid,$3::uuid,$4,$5::jsonb,$6) AS id',[actor,seasonId(r.operationId),r.seasonId?seasonId(r.seasonId):null,seasonRevision(r.expectedRevision),JSON.stringify(rules),hash(nk,r)]));
  if(!rows.length)throw new Error('Season save unavailable');return mutationResult(nk,rows[0].id,r.operationId);
}
export function rpcAdminValidateSeasonV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.edit_drafts');var r=seasonRequest(payload,['seasonId','expectedRevision']),sid=seasonId(r.seasonId);
  var d=seasonSql(nk,'SELECT season_admin_detail($1::uuid)::text AS result',[sid]);if(d.season.revision!==seasonRevision(r.expectedRevision))throw new Error('SEASON_REVISION_CONFLICT');return JSON.stringify(validate(nk,d.rules,sid));
}
export function rpcAdminPreviewSeasonV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.edit_drafts');var req=seasonRequest(payload,['seasonId','expectedRevision']),sid=seasonId(req.seasonId);
  var d=seasonSql(nk,'SELECT season_admin_detail($1::uuid)::text AS result',[sid]);if(d.season.revision!==seasonRevision(req.expectedRevision))throw new Error('SEASON_REVISION_CONFLICT');
  var rules:SeasonRules=d.rules,validation=validate(nk,rules,sid),now=Date.now(),id=nk.uuidv4();
  var population=seasonRows(nk.sqlQuery(`SELECT (SELECT count(*) FROM season_eligible_accounts()) accounts,
    (SELECT count(DISTINCT st.user_id) FROM storage st JOIN season_eligible_accounts() a ON a.user_id=st.user_id
      WHERE st.collection='presence' AND st.key='online' AND st.update_time>now()-interval '30 days') active_accounts`))[0];
  var scenarios=[
    {id:'new_player',label:'New player',rating:rules.seed.base,qualified:false,place:null,rewardIds:[]},
    {id:'late_entrant',label:'Late entrant uses published base',rating:rules.seed.base,qualified:false,place:null,rewardIds:[]},
    {id:'barely_qualified',label:'Exactly meets qualification',rating:rules.seed.base,qualified:true,place:2,rewardIds:[]},
    {id:'tied_cutoff',label:'Equal ratings share cutoff entitlement',rating:rules.seed.base+rules.scoring.magnitude,qualified:true,place:1,rewardIds:[]},
    {id:'below_minimum_field',label:'Placement rewards withheld below minimum field',rating:rules.seed.base,qualified:true,place:1,rewardIds:[]},
    {id:'capped_pair',label:'Daily repeat cap: no seasonal rating or qualification',rating:rules.seed.base,qualified:false,place:null,rewardIds:[]},
    {id:'forfeiter',label:'Legitimate played forfeit: rating, no qualification',rating:Math.max(rules.seed.floor,rules.seed.base-rules.scoring.magnitude),qualified:false,place:null,rewardIds:[]},
    {id:'reviewed',label:'Integrity review holds ranking and rewards',rating:rules.seed.base,qualified:false,place:null,rewardIds:[]},
    {id:'delayed_result',label:'Accepted within deadline, processed later',rating:rules.seed.base+rules.scoring.magnitude,qualified:true,place:1,rewardIds:[]},
    {id:'offline_recipient',label:'Offline recipient retains automatic permanent ownership',rating:rules.seed.base,qualified:true,place:2,rewardIds:[]},
    {id:'archived',label:'Archived results and permanent grants remain readable',rating:rules.seed.base,qualified:true,place:2,rewardIds:[]},
  ];
  scenarios.forEach(function(s){
    var games=s.qualified?rules.qualification.games:s.id==='new_player'||s.id==='late_entrant'?0:Math.min(10,rules.qualification.games-1);
    var opponents=s.qualified?rules.qualification.opponents:Math.min(3,rules.qualification.opponents);
    var earnedPeak=s.id==='barely_qualified'?rules.seed.base:s.qualified?s.rating:null;
    var field=s.id==='below_minimum_field'?rules.minimumPlacementField-1:rules.minimumPlacementField;
    var families:{[k:string]:any}={};rules.rewardRules.forEach(function(rr){
      var eligible=s.id!=='reviewed'&&(rr.basis==='participation'&&games>=(rr.minimumGames||0)&&opponents>=(rr.minimumOpponents||0)
        ||rr.basis==='earned_tier'&&s.qualified&&earnedPeak!==null&&earnedPeak>=(rr.minimumRating||0)
        ||rr.basis==='placement'&&s.qualified&&field>=rules.minimumPlacementField&&(s.place||Infinity)<=(rr.maximumPlace||0));
      if(eligible){var score=rr.basis==='placement'?-(rr.maximumPlace||0):rr.basis==='earned_tier'?rr.minimumRating||0:(rr.minimumGames||0)*100+(rr.minimumOpponents||0);var old=families[rr.family];if(!old||score>old.score||score===old.score&&rr.id<old.ruleId)families[rr.family]={score:score,id:rr.rewardId,ruleId:rr.id};}
    });s.rewardIds=Object.keys(families).map(function(k){return families[k].id;}) as never[];
  });
  var preview={seasonId:sid,revision:d.season.revision,rules:rules,validation:validation,previewId:id,generatedAtMs:now,expiresAtMs:now+900000,
    sample:{accounts:Number(population?.accounts)||0,activeAccounts:Number(population?.active_accounts)||0,windowDays:30,estimate:true},
    seeds:[rules.seed.floor,rules.seed.base,Math.min(rules.seed.ceiling,rules.seed.base+1000),rules.seed.ceiling].map(function(x){return {source:x,seed:seasonSeedRating(x,rules.seed)};}),scenarios:scenarios};
  var saved=seasonRows(nk.sqlQuery(`INSERT INTO season_previews(id,season_id,revision,rules_hash,dependency_hash,document)
    SELECT $1::uuid,id,revision,$4,$5,$6::jsonb FROM seasons WHERE id=$2::uuid AND revision=$3 RETURNING id`,[id,sid,d.season.revision,validation.rulesHash,validation.dependencyHash,JSON.stringify(preview)]));
  if(!saved.length)throw new Error('SEASON_REVISION_CONFLICT');return JSON.stringify(preview);
}
export function rpcAdminPublishSeasonV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.publish'),r=seasonRequest(payload,['operationId','seasonId','expectedRevision','previewId','reason']),sid=seasonId(r.seasonId);
  nk.sqlQuery('SELECT season_publish($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6)',[actor,seasonId(r.operationId),sid,seasonRevision(r.expectedRevision),seasonId(r.previewId),hash(nk,r)]);return mutationResult(nk,sid,r.operationId);
}
export function rpcAdminSeasonOperationV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var r=seasonRequest(payload,['operationId','seasonId','expectedRevision','operation','reason','startsAtMs','endsAtMs','name','description','entitlementId','correctionPreviewId']);
  var caps:{[key:string]:string}={pause:'seasons.operate',resume:'seasons.operate',cancel:'seasons.cancel',reschedule:'seasons.publish',presentation:'seasons.publish',finalize:'seasons.operate',archive:'seasons.operate',reconcile:'seasons.operate',retry_awards:'seasons.retry',correct_outcome:'seasons.correct'};
  if(!caps[r.operation])throw new Error('Unsupported season operation');var actor=auth(ctx,logger,nk,caps[r.operation]),sid=seasonId(r.seasonId);r.reason=seasonReason(r.reason);
  if(r.operation==='reschedule'&&(!Number.isSafeInteger(r.startsAtMs)||!Number.isSafeInteger(r.endsAtMs)))throw new Error('UTC millisecond dates required');
  if(r.operation==='presentation'){var rules=seasonSql(nk,'SELECT season_rules($1::uuid)::text AS result',[sid]);if(r.name)rules.name=r.name;if(r.description)rules.description=r.description;var issues=validateSeasonRules(rules);if(issues.length)throw new Error('Invalid presentation revision: '+JSON.stringify(issues));}
  if(r.entitlementId)seasonId(r.entitlementId);if(r.correctionPreviewId)seasonId(r.correctionPreviewId);
  nk.sqlQuery('SELECT season_operation($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::jsonb,$7)',[actor,seasonId(r.operationId),sid,seasonRevision(r.expectedRevision),r.operation,JSON.stringify(r),hash(nk,r)]);return mutationResult(nk,sid,r.operationId);
}
export function rpcAdminPreviewSeasonCorrectionV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.correct');var r=seasonRequest(payload,['seasonId','expectedRevision','reason']);return JSON.stringify(seasonSql(nk,'SELECT season_correction_preview($1::uuid,$2,$3)::text AS result',[seasonId(r.seasonId),seasonRevision(r.expectedRevision),seasonReason(r.reason)]));
}
function caseDto(r:any):any{return {id:r.id,seasonId:r.season_id,userId:r.user_id,matchId:r.match_id,state:r.state,reason:r.reason,evidence:seasonJson(r.evidence_text),
  createdAtMs:Number(r.created_at_ms),resolvedAtMs:r.resolved_at_ms?Number(r.resolved_at_ms):null,decisionReason:r.decision_reason};}
export function rpcAdminListSeasonCasesV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.review');var r=seasonRequest(payload,['seasonId','state','cursor','limit']),limit=seasonLimit(r.limit);
  if(r.state!==undefined&&['open','released','disqualified','excluded'].indexOf(r.state)<0)throw new Error('Invalid case state');
  var rows=seasonRows(nk.sqlQuery(`SELECT *,evidence::text AS evidence_text,season_ms(created_at) created_at_ms,season_ms(resolved_at) resolved_at_ms FROM season_cases
    WHERE season_id=$1::uuid AND($2::text IS NULL OR state=$2) AND($3::uuid IS NULL OR id<$3::uuid) ORDER BY id DESC LIMIT $4`,[seasonId(r.seasonId),r.state||null,r.cursor?seasonId(r.cursor):null,limit+1]));
  return JSON.stringify({cases:rows.slice(0,limit).map(caseDto),nextCursor:rows.length>limit?rows[limit-1].id:null});
}
export function rpcAdminGetSeasonCaseV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.review');var r=seasonRequest(payload,['seasonId','caseId']);var rows=seasonRows(nk.sqlQuery('SELECT *,evidence::text AS evidence_text,season_ms(created_at) created_at_ms,season_ms(resolved_at) resolved_at_ms FROM season_cases WHERE season_id=$1::uuid AND id=$2::uuid',[seasonId(r.seasonId),seasonId(r.caseId)]));if(!rows.length)throw new Error('Season case not found');return JSON.stringify(caseDto(rows[0]));
}
export function rpcAdminReviewSeasonCaseV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.review'),r=seasonRequest(payload,['operationId','seasonId','expectedRevision','caseId','decision','reason']),sid=seasonId(r.seasonId);
  if(['release','disqualify','exclude'].indexOf(r.decision)<0)throw new Error('Unsupported review decision');r.reason=seasonReason(r.reason);
  nk.sqlQuery('SELECT season_review_case($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,$8)',[actor,seasonId(r.operationId),sid,seasonRevision(r.expectedRevision),seasonId(r.caseId),r.decision,r.reason,hash(nk,r)]);return mutationResult(nk,sid,r.operationId);
}
export function rpcAdminCreateSeasonCaseV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.review'),r=seasonRequest(payload,['operationId','seasonId','expectedRevision','userId','matchId','reason','evidence']),sid=seasonId(r.seasonId);
  if(r.userId)seasonId(r.userId);if(r.matchId&&(typeof r.matchId!=='string'||r.matchId.length>200))throw new Error('Invalid match identity');
  if(!Array.isArray(r.evidence)||r.evidence.length>20||r.evidence.some(function(e:any){return typeof e!=='string'||e.length>200;}))throw new Error('Provide bounded evidence references');r.reason=seasonReason(r.reason);
  nk.sqlQuery('SELECT season_open_case($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6,$7,$8::jsonb,$9)',[actor,seasonId(r.operationId),sid,seasonRevision(r.expectedRevision),r.userId||null,r.matchId||null,r.reason,JSON.stringify(r.evidence),hash(nk,r)]);return mutationResult(nk,sid,r.operationId);
}
export function rpcAdminGetSeasonJobV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.view');var r=seasonRequest(payload,['seasonId','jobId','cursor','limit']),limit=seasonLimit(r.limit);
  var rows=seasonRows(nk.sqlQuery(`SELECT *,season_ms(lease_expires_at) lease_ms,season_ms(next_attempt_at) next_ms,season_ms(updated_at) updated_ms
    FROM season_jobs WHERE season_id=$1::uuid AND($2::uuid IS NULL OR id=$2::uuid) AND($3::uuid IS NULL OR id<$3::uuid) ORDER BY id DESC LIMIT $4`,[seasonId(r.seasonId),r.jobId?seasonId(r.jobId):null,r.cursor?seasonId(r.cursor):null,limit+1]));
  return JSON.stringify({jobs:rows.slice(0,limit).map(function(j){return {id:j.id,seasonId:j.season_id,kind:j.kind,state:j.state,generation:Number(j.generation),attempts:Number(j.attempts),leaseOwner:j.lease_owner,leaseExpiresAtMs:j.lease_ms?Number(j.lease_ms):null,nextAttemptAtMs:Number(j.next_ms),checkpoint:Number(j.checkpoint),error:j.error,updatedAtMs:Number(j.updated_ms)};}),nextCursor:rows.length>limit?rows[limit-1].id:null});
}
export function rpcAdminListSeasonParticipantsV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var viewer=auth(ctx,logger,nk,'seasons.view'),r=seasonRequest(payload,['seasonId','cursor','limit','eligibility','userId']),limit=seasonLimit(r.limit);
  if(r.eligibility!==undefined&&['eligible','review','disqualified','excluded'].indexOf(r.eligibility)<0)throw new Error('Invalid eligibility');
  var rows=seasonRows(nk.sqlQuery(`SELECT user_id,season_entry_json(e)::text AS entry FROM season_entries e WHERE season_id=$1::uuid
    AND($2::uuid IS NULL OR user_id>$2::uuid) AND($3::text IS NULL OR eligibility=$3) AND($5::uuid IS NULL OR user_id=$5::uuid) ORDER BY user_id LIMIT $4`,[seasonId(r.seasonId),r.cursor?seasonId(r.cursor):null,r.eligibility||null,limit+1,r.userId?seasonId(r.userId):null]));
  return JSON.stringify({participants:enrichSeasonRows(nk,viewer,rows.slice(0,limit).map(function(e){return seasonJson(e.entry);})),nextCursor:rows.length>limit?rows[limit-1].user_id:null});
}
export function rpcAdminGetSeasonParticipantV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var viewer=auth(ctx,logger,nk,'seasons.review'),r=seasonRequest(payload,['seasonId','userId','cursor','limit']),sid=seasonId(r.seasonId),user=seasonId(r.userId),limit=seasonLimit(r.limit);
  var cursor=r.cursor?Number(r.cursor):Number.MAX_SAFE_INTEGER;if(!Number.isSafeInteger(cursor)||cursor<1)throw new Error('Invalid participant result cursor');
  var entry=seasonRows(nk.sqlQuery('SELECT season_entry_json(e)::text AS entry FROM season_entries e WHERE season_id=$1::uuid AND user_id=$2::uuid',[sid,user]));
  var seed=seasonRows(nk.sqlQuery('SELECT source_rating,seed_rating,season_ms(captured_at) captured_at_ms FROM season_seed_snapshots WHERE season_id=$1::uuid AND user_id=$2::uuid',[sid,user]));
  var results=seasonRows(nk.sqlQuery(`SELECT a.match_id,a.ordinal,src.id source_id,coalesce(src.status,a.status) status,coalesce(src.facts->>'reason',a.terminal_reason) reason,
    l.before_rating,l.after_rating,l.delta,coalesce(l.qualified_credit,false) qualification_credit,season_ms(src.completed_at) completed_at_ms
    FROM season_match_admissions a LEFT JOIN season_result_sources src ON src.admission_id=a.id
    LEFT JOIN LATERAL(SELECT * FROM season_rating_ledger WHERE source_id=src.id AND user_id=$2::uuid ORDER BY projection_revision DESC LIMIT 1) l ON true
    WHERE a.season_id=$1::uuid AND (a.user_low=$2::uuid OR a.user_high=$2::uuid) AND a.ordinal<$3 ORDER BY a.ordinal DESC LIMIT $4`,[sid,user,cursor,limit+1]));
  var cases=seasonRows(nk.sqlQuery('SELECT *,evidence::text AS evidence_text,season_ms(created_at) created_at_ms,season_ms(resolved_at) resolved_at_ms FROM season_cases WHERE season_id=$1::uuid AND user_id=$2::uuid ORDER BY created_at DESC LIMIT 30',[sid,user]));
  return JSON.stringify({seasonId:sid,userId:user,entry:entry.length?enrichSeasonRows(nk,viewer,[seasonJson(entry[0].entry)])[0]:null,
    seed:seed.length?{sourceRating:Number(seed[0].source_rating),seedRating:Number(seed[0].seed_rating),capturedAtMs:Number(seed[0].captured_at_ms)}:null,
    results:results.slice(0,limit).map(function(x){return {matchId:x.match_id,sourceId:x.source_id,status:x.status,reason:x.reason,beforeRating:x.before_rating===null?null:Number(x.before_rating),afterRating:x.after_rating===null?null:Number(x.after_rating),delta:x.delta===null?null:Number(x.delta),qualificationCredit:x.qualification_credit,completedAtMs:x.completed_at_ms?Number(x.completed_at_ms):null,ordinal:Number(x.ordinal)};}),nextResultsCursor:results.length>limit?String(results[limit-1].ordinal):null,
    rewards:seasonRewardRows(nk,sid,user),cases:cases.map(caseDto)});
}
export function rpcAdminListSeasonAuditV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.audit');var r=seasonRequest(payload,['seasonId','cursor','limit']),limit=seasonLimit(r.limit),cursor=r.cursor?Number(r.cursor):Number.MAX_SAFE_INTEGER;
  if(!Number.isSafeInteger(cursor)||cursor<1)throw new Error('Invalid audit cursor');
  var rows=seasonRows(nk.sqlQuery('SELECT *,before_data::text before_text,after_data::text after_text,season_ms(created_at) created_at_ms FROM season_audit WHERE season_id=$1::uuid AND id<$2 ORDER BY id DESC LIMIT $3',[seasonId(r.seasonId),cursor,limit+1]));
  return JSON.stringify({audit:rows.slice(0,limit).map(function(a){return {id:Number(a.id),seasonId:a.season_id,operationId:a.operation_id,actorId:a.actor_id,action:a.action,reason:a.reason,createdAtMs:Number(a.created_at_ms),before:a.before_text?seasonJson(a.before_text):null,after:a.after_text?seasonJson(a.after_text):null};}),nextCursor:rows.length>limit?String(rows[limit-1].id):null});
}
export function rpcAdminGetSeasonControlV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.view');seasonRequest(payload,[]);return JSON.stringify(seasonControlDto(nk,logger));
}
function seasonControlDto(nk:nkruntime.Nakama,logger:nkruntime.Logger):any {
  var c=seasonRows(nk.sqlQuery('SELECT *,season_ms(worker_heartbeat_at) heartbeat_ms FROM season_control WHERE singleton'))[0];
  if(!c)throw new Error('Season control unavailable');var schemaReady=readSchemaReadiness(nk,logger);
  var stages=seasonRows(nk.sqlQuery('SELECT stage,season_ms(attempted_at) attempted_ms,season_ms(succeeded_at) succeeded_ms,last_error FROM season_worker_stages ORDER BY stage'));
  var workerStages=stages.map(function(s){return {name:s.stage,lastAttemptAtMs:s.attempted_ms?Number(s.attempted_ms):null,lastSuccessAtMs:s.succeeded_ms?Number(s.succeeded_ms):null,error:s.last_error||null};});
  var workerHealthy=workerStages.length===5 && workerStages.every(function(s){return !s.error && s.lastSuccessAtMs && s.lastSuccessAtMs>Date.now()-300000;});
  return {workerStages:workerStages,revision:Number(c.revision),admissionsEnabled:c.admissions_enabled,applicationEnabled:c.application_enabled,grantsEnabled:c.grants_enabled,
    deliveryEnabled:c.delivery_enabled,uiEnabled:c.ui_enabled,publicationEnabled:c.publication_enabled,workerHeartbeatAtMs:c.heartbeat_ms?Number(c.heartbeat_ms):null,schemaReady:schemaReady,
    publicationReady:workerHealthy&&schemaReady&&c.publication_enabled&&c.admissions_enabled&&c.application_enabled&&c.grants_enabled&&c.ui_enabled&&c.heartbeat_ms&&Number(c.heartbeat_ms)>Date.now()-300000?true:false};
}
export function rpcAdminUpdateSeasonControlV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.configure'),r=seasonRequest(payload,['operationId','expectedRevision','reason','admissionsEnabled','applicationEnabled','grantsEnabled','deliveryEnabled','uiEnabled','publicationEnabled']);
  ['admissionsEnabled','applicationEnabled','grantsEnabled','deliveryEnabled','uiEnabled','publicationEnabled'].forEach(function(k){if(typeof r[k]!=='boolean')throw new Error('Season switches must be booleans');});r.reason=seasonReason(r.reason);
  return JSON.stringify(seasonSql(nk,'SELECT season_update_control($1::uuid,$2::uuid,$3,$4::jsonb,$5,$6,$7)::text AS result',[actor,seasonId(r.operationId),seasonRevision(r.expectedRevision),JSON.stringify(r),r.reason,hash(nk,r),readSchemaReadiness(nk,logger)]));
}
export function rpcAdminListSeasonControlAuditV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.audit');var r=seasonRequest(payload,['cursor','limit']),limit=seasonLimit(r.limit),cursor=r.cursor?Number(r.cursor):Number.MAX_SAFE_INTEGER;
  if(!Number.isSafeInteger(cursor)||cursor<1)throw new Error('Invalid control audit cursor');
  var rows=seasonRows(nk.sqlQuery('SELECT id,operation_id,actor_id,reason,season_ms(created_at) created_at_ms,before_data::text before_text,after_data::text after_text FROM season_control_audit WHERE id<$1 ORDER BY id DESC LIMIT $2',[cursor,limit+1]));
  return JSON.stringify({audit:rows.slice(0,limit).map(function(a){return {id:Number(a.id),operationId:a.operation_id,actorId:a.actor_id,reason:a.reason,createdAtMs:Number(a.created_at_ms),before:seasonJson(a.before_text),after:seasonJson(a.after_text)};}),nextCursor:rows.length>limit?String(rows[limit-1].id):null});
}
