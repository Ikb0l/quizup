import { INITIAL_PROGRESSION_CATALOGUE } from './catalogue';
import { AchievementItem, Catalogue, DEFAULT_PREFERENCES, DEFAULT_SELECTIONS, OwnerSnapshot, Receipt, RewardItem, TopicProgress } from './contracts';
import { progressionLevel } from './rules';
import { getPermanentSeasonIdentity } from './season-identity';

function rows(nk: nkruntime.Nakama,sql: string,args: any[] = []): any[] { var result = nk.sqlQuery(sql,args); return Array.isArray(result) ? result : []; }
function json(value: any): any { return typeof value === 'string' ? JSON.parse(value) : value; }
function scalar(nk: nkruntime.Nakama,sql: string,args: any[] = []): any { var result=rows(nk,sql,args); if (!result.length) return null; return json(result[0].result); }
function number(value: any): number { var n=Number(value || 0); if (!Number.isSafeInteger(n)) throw new Error('PROGRESSION_INTEGER_RANGE'); return n; }
function iso(value: any): string | null { if (!value) return null; var d=new Date(value); if (!isFinite(d.getTime())) throw new Error('INVALID_TIMESTAMP'); return d.toISOString(); }
function copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }

export function getProgressionConfig(nk: nkruntime.Nakama): any | null {
  var present=rows(nk,"SELECT to_regclass('progression_control') IS NOT NULL AS present");
  if (!present.length || !present[0].present) return null;
  return scalar(nk,'SELECT progression_get_config()::text AS result');
}
function catalogue(nk: nkruntime.Nakama,cfg: any): Catalogue {
  if (!cfg) return copy(INITIAL_PROGRESSION_CATALOGUE);
  var result=rows(nk,'SELECT catalogue::text AS catalogue,hash FROM progression_releases WHERE rules_version=$1 AND catalogue_version=$2',[cfg.rulesVersion,cfg.catalogueVersion]);
  if (!result.length) throw new Error('PROGRESSION_RELEASE_UNAVAILABLE');
  var cat=copy(json(result[0].catalogue)) as Catalogue;
  cat.hash=result[0].hash;cat.enabled=cfg.uiEnabled===true;cat.startsAt=iso(cfg.startsAt);
  return cat;
}
export function getProgressionCatalogue(nk: nkruntime.Nakama): Catalogue { return catalogue(nk,getProgressionConfig(nk)); }

/** Stable cohort admission is persisted once. A later percentage reduction cannot remove an enrolled account. */
export function isProgressionEligible(nk: nkruntime.Nakama,userId: string,frozenConfig?: any): boolean {
  var cfg=frozenConfig || getProgressionConfig(nk);
  if (!cfg || !cfg.captureEnabled || (cfg.startsAt && Date.now()<Date.parse(cfg.startsAt))) return false;
  var result=rows(nk,`WITH eligible AS (
    SELECT EXISTS(SELECT 1 FROM progression_accounts WHERE epoch_id=$1 AND user_id=$2 AND enrolled)
      OR (('x'||substr(encode(digest($2::text,'sha256'),'hex'),1,8))::bit(32)::bigint % 100)<$3::int AS yes
  ), admitted AS (
    INSERT INTO progression_accounts(epoch_id,user_id,enrolled) SELECT $1,$2,true FROM eligible WHERE yes
    ON CONFLICT(epoch_id,user_id) DO UPDATE SET enrolled=true RETURNING user_id
  ) SELECT EXISTS(SELECT 1 FROM admitted) AS eligible`,[cfg.epochId,userId,number(cfg.cohortPercent)]);
  return !!(result.length && result[0].eligible);
}
function ownerState(nk: nkruntime.Nakama,userId: string,cfg: any): any {
  return rows(nk,`SELECT a.xp,a.revision,a.enrolled,a.counters::text AS counters,a.selections::text AS selections,a.preferences::text AS preferences,COALESCE(d.earned,0) daily_earned,COALESCE(d.secondary_earned,0) secondary_earned,COALESCE(d.bonus_processed,false) bonus_processed,
    (SELECT count(*) FROM progression_sources s WHERE s.epoch_id=$1 AND s.user_id=$2 AND s.status IN ('pending','review_required')) pending_count,
    (SELECT count(*) FROM progression_sources s WHERE s.epoch_id=$1 AND s.user_id=$2 AND s.status='review_required') review_count,
    (SELECT count(*) FROM progression_sources s WHERE s.epoch_id=$1 AND s.user_id=$2 AND s.acknowledged_at IS NULL AND s.status='applied' AND jsonb_array_length(COALESCE(s.receipt->'unlocks','[]'))>0) unseen_count,
    to_char(((now() AT TIME ZONE 'UTC')::date+1)::timestamp,'YYYY-MM-DD"T"HH24:MI:SS"Z"') resets_at,
    (EXISTS(SELECT 1 FROM progression_accounts x WHERE x.epoch_id=$1 AND x.user_id=$2 AND x.enrolled) OR (('x'||substr(encode(digest($2::text,'sha256'),'hex'),1,8))::bit(32)::bigint%100)<$3::int) cohort_eligible
    FROM (SELECT 1) one LEFT JOIN progression_accounts a ON a.epoch_id=$1 AND a.user_id=$2
    LEFT JOIN progression_daily d ON d.epoch_id=$1 AND d.user_id=$2 AND d.reward_day=(now() AT TIME ZONE 'UTC')::date`,[cfg.epochId,userId,number(cfg.cohortPercent)])[0] || {};
}
export function getProgressionSnapshot(nk: nkruntime.Nakama,userId: string): OwnerSnapshot {
  var cfg=getProgressionConfig(nk),cat=catalogue(nk,cfg);
  var state=cfg ? ownerState(nk,userId,cfg) : {};
  var permanent=getPermanentSeasonIdentity(nk,userId);
  var enabled=!!(cfg && cfg.uiEnabled && state.cohort_eligible && (!cfg.startsAt || Date.now()>=Date.parse(cfg.startsAt)));
  var progress=progressionLevel(number(state.xp),cat.overallThresholds);
  var selections=Object.assign({},state.selections ? json(state.selections) : copy(DEFAULT_SELECTIONS),permanent.selections);
  var preferences=permanent.preferences || (state.preferences ? json(state.preferences) : copy(DEFAULT_PREFERENCES));
  var counters: Record<string,number>={};var raw=json(state.counters)||{};
  Object.keys(raw).forEach(function(k){counters[k]=number(raw[k]);});
  var featured: AchievementItem[]=[];
  if (cfg && selections.showcaseIds.length) featured=achievements(nk,userId,cfg,cat,state).filter(function(a){return a.featured;}).sort(function(a,b){return selections.showcaseIds.indexOf(a.id)-selections.showcaseIds.indexOf(b.id);});
  return { schemaVersion:1,enabled:enabled,collectionEnabled:enabled || permanent.rewards.length>0,status:!enabled ? 'disabled' : number(state.review_count)>0 ? 'review_required' : number(state.pending_count)>0 ? 'pending' : 'ready',epochId:cfg ? cfg.epochId : 'progression-v1',revision:number(state.revision),startedAt:iso(cfg && cfg.startsAt),overall:progress,selections:selections,preferences:preferences,counters:counters,pendingCount:number(state.pending_count),unseenCount:number(state.unseen_count),daily:{earned:number(state.daily_earned),cap:cat.rules.dailyCap,secondaryEarned:number(state.secondary_earned),secondaryCap:cat.rules.secondaryDailyCap,bonusGranted:state.bonus_processed===true,resetsAt:state.resets_at || new Date(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),new Date().getUTCDate()+1)).toISOString()},nextMilestone:cat.milestones.filter(function(m){return m.scope==='overall' && m.level>progress.level;})[0]||null,featured:featured };
}
export function getProgressionTopics(nk: nkruntime.Nakama,userId: string): TopicProgress[] {
  var cfg=getProgressionConfig(nk);if (!cfg) return [];var cat=catalogue(nk,cfg);
  return rows(nk,`SELECT t.topic_id,t.xp,t.revision,i.category_key,i.name,i.archived,to_char(t.last_activity_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_activity_at FROM progression_topics t JOIN progression_topic_identity i ON i.id=t.topic_id WHERE t.epoch_id=$1 AND t.user_id=$2 ORDER BY t.topic_id`,[cfg.epochId,userId]).map(function(row){return {topicId:row.topic_id,revision:number(row.revision),categoryKey:row.category_key || null,name:row.name,archived:row.archived===true,progress:progressionLevel(number(row.xp),cat.topicThresholds),lastActivityAt:iso(row.last_activity_at)};});
}
function achievements(nk: nkruntime.Nakama,userId: string,cfg: any,cat: Catalogue,state?: any): AchievementItem[] {
  state=state || ownerState(nk,userId,cfg);var counters=json(state.counters)||{};var selected=json(state.selections)||DEFAULT_SELECTIONS;
  var earned: {[id:string]:any}={};
  rows(nk,`SELECT achievement_id,to_char(earned_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS earned_at FROM progression_achievements WHERE epoch_id=$1 AND user_id=$2 AND valid`,[cfg.epochId,userId]).forEach(function(row){earned[row.achievement_id]=row;});
  return cat.achievements.map(function(def){var row=earned[def.id];return Object.assign({},def,{progress:number(counters[def.family]),earned:!!row,earnedAt:row ? iso(row.earned_at) : null,featured:!!row && selected.showcaseIds.indexOf(def.id)>=0});});
}
export function getProgressionAchievements(nk: nkruntime.Nakama,userId: string): AchievementItem[] {var cfg=getProgressionConfig(nk);if(!cfg)return [];return achievements(nk,userId,cfg,catalogue(nk,cfg));}
export function getProgressionRewards(nk: nkruntime.Nakama,userId: string): RewardItem[] {
  var permanent=getPermanentSeasonIdentity(nk,userId);
  var cfg=getProgressionConfig(nk);if(!cfg)return permanent.rewards;var cat=catalogue(nk,cfg);var state=ownerState(nk,userId,cfg);var sel=Object.assign({},json(state.selections)||DEFAULT_SELECTIONS,permanent.selections);
  var owned: {[key:string]:boolean}={};rows(nk,'SELECT DISTINCT instance_id FROM progression_entitlement_grants WHERE epoch_id=$1 AND user_id=$2 AND valid',[cfg.epochId,userId]).forEach(function(r){owned[r.instance_id]=true;});
  var topics=rows(nk,'SELECT t.topic_id,i.name FROM progression_topics t JOIN progression_topic_identity i ON i.id=t.topic_id WHERE t.epoch_id=$1 AND t.user_id=$2 ORDER BY t.topic_id',[cfg.epochId,userId]);
  var result: RewardItem[]=[];
  cat.rewards.forEach(function(def){
    var instances=def.topicLevel ? topics : [{topic_id:null,name:null}];
    instances.forEach(function(t){var id=def.id+(t.topic_id ? ':'+t.topic_id : '');result.push(Object.assign({},def,{instanceId:id,owned:!!owned[id],equipped:sel.titleId===id || sel.frameId===id || sel.coverId===id,topicId:t.topic_id,topicName:t.name}));});
  });return result.concat(permanent.rewards);
}
export function captureProgressionSources(nk: nkruntime.Nakama,archives: any[],sources: any[]): {sourceId:string;userId:string}[] {
  return scalar(nk,'SELECT capture_progression_sources($1::jsonb,$2::jsonb)::text AS result',[JSON.stringify(archives),JSON.stringify(sources)]) || [];
}
export function applyProgressionSource(nk: nkruntime.Nakama,sourceId: string): Receipt {return scalar(nk,'SELECT apply_progression_source($1::uuid)::text AS result',[sourceId]);}
export function readProgressionReceipt(nk: nkruntime.Nakama,userId: string,query: {sourceId?:string;matchId?:string}): Receipt {
  if ((!query.sourceId && !query.matchId) || (query.sourceId && query.matchId)) throw new Error('INVALID_REQUEST');
  var cfg=getProgressionConfig(nk);
  if(cfg) {
    var found=rows(nk,`SELECT progression_source_receipt(s)::text AS result,
      s.status='pending' AND EXISTS(SELECT 1 FROM progression_sources earlier
        WHERE earlier.epoch_id=s.epoch_id AND earlier.user_id=s.user_id
          AND earlier.sequence<s.sequence AND earlier.status='review_required') AS blocked_by_review
      FROM progression_sources s WHERE s.user_id=$1 AND s.epoch_id=$2 AND ${query.sourceId ? 's.id=$3::uuid' : 's.match_id=$3'} ORDER BY s.sequence DESC LIMIT 1`,[userId,cfg.epochId,query.sourceId || query.matchId]);
    if(found.length) {
      var receipt=json(found[0].result);
      if(found[0].blocked_by_review===true) receipt.reason='earlier_result_under_review';
      return receipt;
    }
  }
  if(query.sourceId) throw new Error('RECEIPT_UNAVAILABLE');
  var membership=rows(nk,'SELECT 1 FROM player_match_archive WHERE user_id=$1 AND match_id=$2',[userId,query.matchId]);
  if(!membership.length) throw new Error('RECEIPT_UNAVAILABLE');
  return {schemaVersion:1,sourceId:null,matchId:query.matchId || null,status:cfg && cfg.captureEnabled ? 'unconfirmed' : 'disabled',reason:cfg && cfg.captureEnabled ? 'completion_not_confirmed' : 'progression_disabled',rulesVersion:cfg ? cfg.rulesVersion : 'xp-v1',catalogueVersion:cfg ? cfg.catalogueVersion : 'identity-v1',revision:0,completedAt:null};
}
export function listProgressionReceipts(nk: nkruntime.Nakama,userId: string,request: any): {items:Receipt[];nextCursor:string|null} {
  var cfg=getProgressionConfig(nk);if(!cfg)return {items:[],nextCursor:null};
  var limit=request.limit===undefined ? 20 : number(request.limit);if(limit<1 || limit>50)throw new Error('INVALID_LIMIT');
  var cursor=request.cursor===undefined || request.cursor===null ? null : String(request.cursor);
  if(cursor!==null && (!/^[1-9][0-9]{0,15}$/.test(cursor) || !Number.isSafeInteger(Number(cursor))))throw new Error('INVALID_CURSOR');
  if(request.mode && ['ranked','practice','challenge','friend_challenge','bot','tournament','all'].indexOf(request.mode)<0)throw new Error('INVALID_MODE');
  if(request.topicId && !/^[0-9a-f-]{36}$/i.test(request.topicId))throw new Error('INVALID_TOPIC');
  var found=rows(nk,`SELECT s.sequence,progression_source_receipt(s)::text AS receipt FROM progression_sources s WHERE s.user_id=$1 AND s.epoch_id=$2 AND ($3::bigint IS NULL OR s.sequence<$3) AND ($4::text IS NULL OR s.facts->>'mode'=$4) AND ($5::uuid IS NULL OR EXISTS(SELECT 1 FROM progression_ledger l WHERE l.source_id=s.id AND l.scope='topic' AND l.topic_id=$5)) ORDER BY s.sequence DESC LIMIT $6`,[userId,cfg.epochId,cursor,request.mode && request.mode!=='all' ? request.mode : null,request.topicId || null,limit+1]);
  return {items:found.slice(0,limit).map(function(r){return json(r.receipt);}),nextCursor:found.length>limit ? String(found[limit-1].sequence) : null};
}
export function updateProgressionProfile(nk: nkruntime.Nakama,userId: string,request: any): OwnerSnapshot {
  scalar(nk,'SELECT update_progression_profile($1::uuid,$2::jsonb)::text AS result',[userId,JSON.stringify(request)]);return getProgressionSnapshot(nk,userId);
}
export function ackProgressionCelebrations(nk: nkruntime.Nakama,userId: string,sourceIds: string[]): void {
  if(!Array.isArray(sourceIds) || sourceIds.length>50 || sourceIds.some(function(id){return typeof id!=='string' || !/^[0-9a-f-]{36}$/i.test(id);}))throw new Error('INVALID_SOURCE_IDS');
  if(!sourceIds.length)return;
  nk.sqlExec('UPDATE progression_sources SET acknowledged_at=COALESCE(acknowledged_at,now()) WHERE user_id=$1 AND id IN (SELECT value::uuid FROM jsonb_array_elements_text($2::jsonb))',[userId,JSON.stringify(sourceIds)]);
}
export function reconcileProgression(nk: nkruntime.Nakama,limit: number,deadlineMs = Infinity): any {
  var cfg=getProgressionConfig(nk);var began=Date.now();var result={processed:0,applied:0,ineligible:0,retries:0,reviewRequired:0,pending:0,paused:!cfg || !cfg.applyEnabled};
  if(!cfg)return result;
  if(!Number.isSafeInteger(limit) || limit<1 || limit>50)throw new Error('INVALID_LIMIT');
  if(cfg.applyEnabled) {
    var pending=rows(nk,`SELECT s.id,s.attempts FROM progression_sources s WHERE s.epoch_id=$1 AND s.status='pending' AND s.next_attempt_at<=now() AND NOT EXISTS(SELECT 1 FROM progression_sources p WHERE p.epoch_id=s.epoch_id AND p.user_id=s.user_id AND p.sequence<s.sequence AND p.status IN ('pending','review_required')) ORDER BY s.next_attempt_at,s.id LIMIT $2`,[cfg.epochId,limit]);
    for(var i=0;i<pending.length && Date.now()-began<2000 && Date.now()+500<deadlineMs;i++) {
      try {var receipt=applyProgressionSource(nk,pending[i].id);result.processed++;if(receipt.status==='applied')result.applied++;else if(receipt.status==='ineligible')result.ineligible++;else if(receipt.status==='review_required')result.reviewRequired++;}
      catch(error) {
        // The HTTP caller may already have closed its context. Retain this
        // source for the next cron tick instead of recording a false failure
        // (or issuing another SQL command against the canceled context).
        if(Date.now()+500>=deadlineMs || /context canceled|context deadline exceeded/i.test(String(error))) {
          return Object.assign(result,{interrupted:true});
        }
        var attempt=number(pending[i].attempts)+1;var delay=[10,30,60,120,300][Math.min(attempt-1,4)];
        nk.sqlExec("UPDATE progression_sources SET attempts=attempts+1,next_attempt_at=now()+($2::int*interval '1 second'),last_error='application_failed',status=CASE WHEN attempts+1>=10 THEN 'review_required' ELSE status END WHERE id=$1 AND status='pending'",[pending[i].id,delay]);result.retries++;if(attempt>=10)result.reviewRequired++;
      }
    }
  }
  result.pending=number((rows(nk,"SELECT count(*) count FROM progression_sources WHERE epoch_id=$1 AND status IN ('pending','review_required')",[cfg.epochId])[0]||{}).count);
  // The cron RPC writes one aggregate heartbeat after its bounded batches.
  // Public/admin single-batch reconciliation retains its own health update.
  if(!Number.isFinite(deadlineMs)) nk.sqlExec('UPDATE progression_runner_health SET last_run_at=now(),summary=$1::jsonb WHERE singleton',[JSON.stringify(result)]);
  return result;
}
