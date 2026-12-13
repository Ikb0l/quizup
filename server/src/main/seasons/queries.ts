import { SeasonContext, SeasonOverview, SeasonRules, SeasonStanding } from '../../shared/seasons';
import { getLeaderboardIdentities } from '../leaderboard-identities';
import { requireSeasonUser, seasonId, seasonJson, seasonLimit, seasonRequest, seasonRows, seasonSql } from './db';
function respond(value:any):string {var encoded=JSON.stringify(value);if(encoded.length>100000)throw new Error('Season response exceeds supported budget');return encoded;}
export function enrichSeasonRows(nk:nkruntime.Nakama,viewer:string,rows:any[]):any[] {
  if(!rows.length)return rows;var ids=rows.map(function(r){return r.userId;}).filter(Boolean);
  var blocked=seasonRows(nk.sqlQuery(`SELECT CASE WHEN user_id=$1::uuid THEN blocked_user_id ELSE user_id END id FROM blocked_users
    WHERE user_id=$1::uuid AND blocked_user_id=ANY($2::uuid[]) OR blocked_user_id=$1::uuid AND user_id=ANY($2::uuid[])`,[viewer,ids]));
  var hidden:{[id:string]:boolean}={};blocked.forEach(function(r){hidden[r.id]=true;});
  var privateAccounts=seasonRows(nk.sqlQuery(`SELECT target.id FROM unnest($1::uuid[]) AS target(id) LEFT JOIN users u ON u.id=target.id
    WHERE u.id IS NULL OR u.disable_time<>to_timestamp(0) OR EXISTS(SELECT 1 FROM user_bans b WHERE b.user_id=target.id AND b.is_active AND (b.is_permanent OR b.expires_at IS NULL OR b.expires_at>now()))`,[ids]));
  privateAccounts.forEach(function(r){hidden[r.id]=true;});
  var identities=getLeaderboardIdentities(nk,ids.filter(function(id){return !hidden[id];}));
  return rows.map(function(row){var identity=identities[row.userId];return Object.assign({},row,{displayName:identity?identity.name:'Player',avatarUrl:identity?identity.avatarUrl:''});});
}
export function seasonRewardRows(nk:nkruntime.Nakama,sid:string,user:string):any[] {
  var r:SeasonRules=seasonSql(nk,'SELECT season_rules($1::uuid)::text AS result',[sid]);
  var owned=seasonRows(nk.sqlQuery(`SELECT id,instance_id,state,reward_rule::text reward_rule_text,receipt_id,season_ms(granted_at) granted_at_ms,season_ms(acknowledged_at) acknowledged_at_ms
    FROM season_reward_entitlements WHERE season_id=$1::uuid AND user_id=$2::uuid`,[sid,user]));
  var selections:any[]=[];
  var exists=seasonRows(nk.sqlQuery("SELECT to_regclass('season_profile_selections') IS NOT NULL AS available"));
  if(exists[0]&&exists[0].available)selections=seasonRows(nk.sqlQuery('SELECT instance_id FROM season_profile_selections WHERE user_id=$1::uuid',[user]));
  var seen:{[id:string]:boolean}={};
  return r.rewardRules.map(function(rule){var definition=r.rewards.find(function(d){return d.id===rule.rewardId;});if(!definition)throw new Error('Frozen reward definition missing');
    var instance='season:'+sid+':'+definition.id+':v'+definition.version;
    if(seen[instance])return null;seen[instance]=true;
    var e=owned.find(function(row){return row.instance_id===instance;});if(e&&e.reward_rule_text)rule=seasonJson(e.reward_rule_text);
    return {instanceId:instance,entitlementId:e?e.id:null,seasonId:sid,definition:definition,rule:rule,state:e?e.state:'locked',receiptId:e?e.receipt_id:null,
      grantedAtMs:e&&e.granted_at_ms?Number(e.granted_at_ms):null,acknowledgedAtMs:e&&e.acknowledged_at_ms?Number(e.acknowledged_at_ms):null,
      equipped:selections.some(function(s){return s.instance_id===instance;})};}).filter(function(row){return row!==null;});
}
export function seasonOutcome(nk:nkruntime.Nakama,sid:string,user:string):any {
  var result=seasonSql(nk,`SELECT jsonb_build_object('seasonId',s.id,'seasonNumber',s.season_number,'name',season_rules(s.id)->'name',
    'revision',f.revision,'rulesHash',f.rules_hash,'publishedAtMs',season_ms(f.published_at),'qualifiedField',f.qualified_field,
    'correctionNotice',f.correction_notice,'delivery',season_delivery_state(s.id),'ownStanding',
      CASE WHEN o.user_id IS NULL THEN NULL ELSE jsonb_build_object('userId',o.user_id,'displayName','Player','avatarUrl','','place',o.place,'rating',o.rating,
        'earnedPeakRating',o.earned_peak_rating,'gamesPlayed',o.games_played,'ratedGames',o.rated_games,'qualifyingGames',o.qualifying_games,
        'distinctOpponents',o.distinct_opponents,'eligibility',o.eligibility,'qualified',o.qualified,'revision',f.revision) END)::text AS result
    FROM seasons s JOIN season_finalizations f ON f.season_id=s.id AND f.revision=s.outcome_revision
    LEFT JOIN season_outcomes o ON o.season_id=s.id AND o.revision=f.revision AND o.user_id=$2::uuid
    WHERE s.id=$1::uuid AND s.removed_from_app_at IS NULL AND s.lifecycle IN('finalized','archived')`,[sid,user]);
  if(result.ownStanding)result.ownStanding=enrichSeasonRows(nk,user,[result.ownStanding])[0];return result;
}
export function rpcGetSeasonOverviewV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),request=seasonRequest(payload,['seasonId']);
  var ctl=seasonRows(nk.sqlQuery('SELECT ui_enabled,admissions_enabled FROM season_control WHERE singleton'))[0];
  var base:any={schemaVersion:1,available:false,serverNowMs:Date.now(),seasonId:null,season:null,rules:null,rulesRevision:0,presentationRevision:0,
    state:'unavailable',admissionsPaused:false,scheduledStartsAtMs:null,actualStartsAtMs:null,endsAtMs:null,settlesByMs:null,qualification:null,ownStanding:null,
    boardSnapshotId:null,boardExpiresAtMs:null,placePending:false,nextGoal:null,delivery:null,notices:[],capabilities:{standings:false,history:true,rewards:false,play:false}};
  if(!ctl||!ctl.ui_enabled)return respond(base);base.available=true;
  var requestedSeasonId=request.seasonId?seasonId(request.seasonId):null;
  // The current view only surfaces a running, settling or scheduled season.
  // Explicit season IDs still open finalized/archived/cancelled history.
  var rows=seasonRows(nk.sqlQuery(`SELECT id FROM seasons WHERE schema_version=1 AND removed_from_app_at IS NULL AND lifecycle<>'draft'
    AND ($1::uuid IS NOT NULL OR lifecycle IN ('scheduled','active','settling'))
    AND ($1::uuid IS NULL OR id=$1::uuid)
    ORDER BY CASE lifecycle WHEN 'active' THEN 0 WHEN 'settling' THEN 1 WHEN 'scheduled' THEN 2 ELSE 3 END,
      CASE WHEN lifecycle='scheduled' THEN start_date END ASC,season_number DESC LIMIT 1`,[requestedSeasonId]));
  if(!rows.length)return respond(base);var sid=rows[0].id;
  var summary=seasonSql(nk,'SELECT season_summary($1::uuid)::text AS result',[sid]);
  summary.admissionsPaused=summary.state==='active'&&(summary.admissionsPaused||!ctl.admissions_enabled);
  var rules:SeasonRules=seasonSql(nk,'SELECT season_rules($1::uuid)::text AS result',[sid]);
  var entryRows=seasonRows(nk.sqlQuery('SELECT season_entry_json(e)::text AS entry,season_ms(qualified_at) qualified_at_ms FROM season_entries e WHERE season_id=$1::uuid AND user_id=$2::uuid',[sid,user]));
  var own=entryRows.length?seasonJson(entryRows[0].entry):null;
  var board=seasonSql(nk,'SELECT season_board($1::uuid,$2::uuid,NULL,0,1,false)::text AS result',[sid,user]);
  if(board.final)own=board.ownStanding;
  var placePending=!!(own&&(!board.ownStanding||board.ownStanding.revision!==own.revision));
  if(own){own.place=placePending?null:board.ownStanding?.place||null;own=enrichSeasonRows(nk,user,[own])[0];}
  var qualification=own?{games:own.qualifyingGames,requiredGames:rules.qualification.games,opponents:own.distinctOpponents,requiredOpponents:rules.qualification.opponents,
    qualified:own.qualified,eligibility:own.eligibility,qualifiedAtMs:entryRows.length&&entryRows[0].qualified_at_ms?Number(entryRows[0].qualified_at_ms):null}:null;
  var notices:any[]=[];
  if(summary.admissionsPaused)notices.push({code:'admissions_paused',message:{en:'Season admissions are paused. Started matches continue.',uz:'Mavsumga qabul to‘xtatildi. Boshlangan o‘yinlar davom etadi.'},createdAtMs:Date.now()});
  if(summary.cancellationReason)notices.push({code:'cancelled',message:{en:summary.cancellationReason,uz:summary.cancellationReason},createdAtMs:Date.now()});
  if(summary.state==='scheduled'&&Date.now()>summary.scheduledStartsAtMs+rules.activationToleranceMs)notices.push({code:'reschedule_required',message:{en:'The season start requires an administrator reschedule.',uz:'Mavsum boshlanishi administrator tomonidan qayta belgilanadi.'},createdAtMs:Date.now()});
  if(summary.outcomeRevision>1)notices.push({code:'outcome_corrected',message:{en:'A reviewed correction has updated this season outcome.',uz:'Tekshirilgan tuzatish mavsum natijasini yangiladi.'},createdAtMs:Date.now()});
  return respond(Object.assign(base,{available:true,seasonId:sid,season:summary,rules:rules,rulesRevision:summary.rulesRevision,presentationRevision:summary.presentationRevision,
    state:summary.state,admissionsPaused:summary.admissionsPaused,scheduledStartsAtMs:summary.scheduledStartsAtMs,actualStartsAtMs:summary.actualStartsAtMs,
    endsAtMs:summary.endsAtMs,settlesByMs:summary.settlesByMs,qualification:qualification,ownStanding:own,boardSnapshotId:board.snapshotId,boardExpiresAtMs:board.expiresAtMs,
    placePending:placePending,nextGoal:!own?{kind:'games',current:0,target:rules.qualification.games}:own.eligibility==='review'?{kind:'review',current:0,target:1}:
      own.qualifyingGames<rules.qualification.games?{kind:'games',current:own.qualifyingGames,target:rules.qualification.games}:
      own.distinctOpponents<rules.qualification.opponents?{kind:'opponents',current:own.distinctOpponents,target:rules.qualification.opponents}:{kind:'qualified',current:1,target:1},
    delivery:summary.delivery,notices:notices,capabilities:{standings:true,history:true,rewards:true,play:summary.state==='active'&&!summary.admissionsPaused&&Date.now()<summary.endsAtMs}}));
}
export function rpcGetSeasonRulesV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireSeasonUser(ctx);var request=seasonRequest(payload,['seasonId']);return respond(seasonSql(nk,`SELECT jsonb_build_object('schemaVersion',1,'seasonId',s.id,'rulesRevision',s.rules_revision,'rulesHash',r.rules_hash,'rules',r.rules)::text AS result
    FROM seasons s JOIN season_rule_revisions r ON r.season_id=s.id AND r.revision=s.rules_revision WHERE s.id=$1::uuid AND s.schema_version=1 AND s.removed_from_app_at IS NULL AND s.lifecycle<>'draft'`,[seasonId(request.seasonId)]));
}
export function rpcListSeasonStandingsV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),request=seasonRequest(payload,['seasonId','view','cursor','limit']);
  if(request.view!==undefined&&request.view!=='top'&&request.view!=='nearby')throw new Error('Unsupported standings view');
  var snapshot:string|null=null,offset=0;
  if(request.cursor){var parts=String(request.cursor).split(':');if(parts.length!==2||!/^\d+$/.test(parts[1]))throw new Error('Invalid season cursor');snapshot=seasonId(parts[0]);offset=Number(parts[1]);}
  var result=seasonSql(nk,'SELECT season_board($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)::text AS result',[seasonId(request.seasonId),user,snapshot,offset,seasonLimit(request.limit),request.view==='nearby'&&!request.cursor]);
  result.rows=enrichSeasonRows(nk,user,result.rows);if(result.ownStanding)result.ownStanding=enrichSeasonRows(nk,user,[result.ownStanding])[0];return respond(result);
}
export function rpcListMySeasonResultsV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),request=seasonRequest(payload,['cursor','limit']);var limit=seasonLimit(request.limit);
  var cursor=request.cursor?Number(request.cursor):2147483647;if(!Number.isSafeInteger(cursor)||cursor<1)throw new Error('Invalid history cursor');
  var rows=seasonRows(nk.sqlQuery(`SELECT s.id,s.season_number FROM seasons s JOIN season_outcomes o ON o.season_id=s.id AND o.revision=s.outcome_revision
    WHERE o.user_id=$1::uuid AND s.removed_from_app_at IS NULL AND s.season_number<$2 AND s.lifecycle IN('finalized','archived') ORDER BY s.season_number DESC LIMIT $3`,[user,cursor,limit+1]));
  return respond({schemaVersion:1,results:rows.slice(0,limit).map(function(row){return seasonOutcome(nk,row.id,user);}),nextCursor:rows.length>limit?String(rows[limit-1].season_number):null,serverNowMs:Date.now()});
}
export function rpcGetSeasonOutcomeV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),request=seasonRequest(payload,['seasonId']);return respond(seasonOutcome(nk,seasonId(request.seasonId),user));
}
export function rpcListSeasonRewardsV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),request=seasonRequest(payload,['seasonId']),sid=seasonId(request.seasonId);
  var visible=seasonRows(nk.sqlQuery("SELECT id FROM seasons WHERE id=$1::uuid AND schema_version=1 AND removed_from_app_at IS NULL AND lifecycle<>'draft'",[sid]));if(!visible.length)throw new Error('Season not found');
  return respond({schemaVersion:1,seasonId:sid,serverNowMs:Date.now(),rewards:seasonRewardRows(nk,sid,user)});
}
export function rpcAckSeasonReceiptV2(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),request=seasonRequest(payload,['receiptId']),id=seasonId(request.receiptId);
  var rows=seasonRows(nk.sqlQuery(`UPDATE season_reward_entitlements SET acknowledged_at=coalesce(acknowledged_at,clock_timestamp())
    WHERE receipt_id=$1::uuid AND user_id=$2::uuid AND state='granted' RETURNING id`,[id,user]));if(!rows.length)throw new Error('Season receipt not found');return respond({acknowledged:true,receiptId:id});
}
/** Owner-only, bounded recovery of actual grants, including those earned offline.
 * Reading never acknowledges, grants or changes XP. The indexed grant owner is
 * joined to its entitlement so revoked/reviewed awards cannot enter the reveal. */
export function rpcListUnseenSeasonRewardsV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),request=seasonRequest(payload,['limit']),limit=Math.min(12,seasonLimit(request.limit));
  var rows=seasonRows(nk.sqlQuery(`SELECT g.receipt_id,g.instance_id,g.season_id,s.season_number,g.definition::text definition_text,
      season_ms(g.granted_at) granted_at_ms
    FROM season_cosmetic_grants g JOIN season_reward_entitlements e ON e.id=g.entitlement_id AND e.user_id=g.user_id
    JOIN seasons s ON s.id=g.season_id
    WHERE g.user_id=$1::uuid AND g.valid AND e.state='granted' AND e.acknowledged_at IS NULL
      AND s.schema_version=1 AND s.removed_from_app_at IS NULL AND s.lifecycle IN('finalized','archived')
    ORDER BY g.granted_at,g.receipt_id LIMIT $2`,[user,limit+1]));
  return respond({schemaVersion:1,serverNowMs:Date.now(),hasMore:rows.length>limit,items:rows.slice(0,limit).map(function(row){
    return {receiptId:row.receipt_id,instanceId:row.instance_id,seasonId:row.season_id,seasonNumber:Number(row.season_number),
      definition:seasonJson(row.definition_text),state:'granted',grantedAtMs:Number(row.granted_at_ms)};
  })});
}
