import { getAdminTelegramIds, requireAdminCapability } from './admin';
import { requireServiceRpcAuth } from './service-rpc-auth';
import { decodeData } from './utils';
import { buildFairPlayFacts, detectFairPlay, FAIR_PLAY_FAMILY, FAIR_PLAY_MAX_FACTS, FAIR_PLAY_VERSION } from './fair-play/detector';
export { buildFairPlayFacts, detectFairPlay, FAIR_PLAY_THRESHOLDS, FAIR_PLAY_VERSION } from './fair-play/detector';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function rows(nk:nkruntime.Nakama,sql:string,params:any[]=[]):any[] { var result=nk.sqlQuery(sql,params);return Array.isArray(result)?result:result.rows || []; }
function json(value:any):any {
  if(typeof value==='string') return JSON.parse(value);
  if(value && typeof value==='object' && (Array.isArray(value) || value.data)) return JSON.parse(decodeData(new Uint8Array(value.data || value)));
  return value;
}
function value(nk:nkruntime.Nakama,sql:string,params:any[]=[]):any {
  var result=rows(nk,sql,params);if(!result.length) return null;return json(result[0].value);
}
function request(payload:string):any { var p=JSON.parse(payload || '{}');if(!p || typeof p!=='object' || Array.isArray(p)) throw new Error('Invalid fair-play request');return p; }
function only(p:any,keys:string[]):void { if(Object.keys(p).some(function(k){return keys.indexOf(k)<0;})) throw new Error('Invalid fair-play request field'); }
export function rpcAdminFairPlayList(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireAdminCapability(ctx,nk,logger,'fair_play.view');
  var p=request(payload);only(p,['status','cursor','limit']);
  if(p.status!==undefined && ['open','reviewing','monitoring','closed'].indexOf(p.status)<0) throw new Error('Invalid fair-play status');
  var limit=p.limit===undefined?25:p.limit;
  if(!Number.isInteger(limit) || limit<1 || limit>50) throw new Error('Invalid fair-play page size');
  var cursor:any=null;
  if(p.cursor!==undefined){
    if(typeof p.cursor!=='string' || p.cursor.length>300) throw new Error('Invalid fair-play cursor');
    cursor=JSON.parse(decodeURIComponent(p.cursor));
    if(!Array.isArray(cursor) || cursor.length!==2 || !Number.isFinite(Date.parse(cursor[0])) || !UUID.test(cursor[1])) throw new Error('Invalid fair-play cursor');
  }
  try {
    var found=rows(nk,`SELECT fair_play_summary(id)::text AS value,updated_at::text AS cursor_at,id::text AS cursor_id FROM fair_play_cases
      WHERE ($1::text IS NULL OR status=$1) AND ($2::timestamptz IS NULL OR (updated_at,id)<($2::timestamptz,$3::uuid))
      ORDER BY updated_at DESC,id DESC LIMIT $4`,[p.status || null,cursor?cursor[0]:null,cursor?cursor[1]:null,limit+1]);
    var more=found.length>limit;found=found.slice(0,limit);var last=found[found.length-1];
    return JSON.stringify({items:found.map(function(r){return json(r.value);}),nextCursor:more?encodeURIComponent(JSON.stringify([last.cursor_at,last.cursor_id])):null,
      health:value(nk,'SELECT fair_play_health()::text AS value')});
  } catch(error){logger.warn('Fair-play list unavailable: '+error);throw new Error('Fair-play source unavailable. Retry shortly.');}
}
export function rpcAdminFairPlayGet(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireAdminCapability(ctx,nk,logger,'fair_play.view');
  var p=request(payload);only(p,['id']);if(!UUID.test(p.id || '')) throw new Error('Invalid fair-play identity');
  var detail:any;
  try{detail=value(nk,'SELECT fair_play_detail($1::uuid)::text AS value',[p.id]);}
  catch(error){logger.warn('Fair-play detail unavailable: '+error);throw new Error('Fair-play source unavailable. Retry shortly.');}
  if(!detail) throw new Error('Fair-play case not found');return JSON.stringify(detail);
}
function failure(code:string,message:string):string {return JSON.stringify({ok:false,error:{code:code,message:message}});}
export function rpcAdminFairPlayReview(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var admin:{telegramId:number;adminLevel:string};
  try{admin=requireAdminCapability(ctx,nk,logger,'fair_play.review');}
  catch(error){return failure('permission','Fair-play review permission is required.');}
  var p:any;
  try{
    p=request(payload);only(p,['id','operationId','expectedRevision','expectedEvidenceRevision','action','reason','monitorUntil']);
    if(!UUID.test(p.id || '') || !UUID.test(p.operationId || '') || !Number.isSafeInteger(p.expectedRevision) || p.expectedRevision<1
      || !Number.isSafeInteger(p.expectedEvidenceRevision) || p.expectedEvidenceRevision<1
      || ['claim','release','note','monitor','clear','confirm','reopen'].indexOf(p.action)<0
      || typeof p.reason!=='string' || p.reason.trim().length<5 || p.reason.length>1000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(p.reason)
      || (p.monitorUntil!==undefined && (typeof p.monitorUntil!=='string' || !Number.isFinite(Date.parse(p.monitorUntil))))) throw new Error('invalid');
  }catch(error){return failure('validation','A valid action, reason and current revisions are required.');}
  if(p.action==='reopen'){
    try{requireAdminCapability(ctx,nk,logger,'fair_play.manage');}
    catch(error){return failure('permission','Fair-play manage permission is required.');}
  }
  try{
    var committed=value(nk,'SELECT fair_play_review($1::uuid,$2::bigint,$3,$4::jsonb)::text AS value',
      [ctx.userId,admin.telegramId,getAdminTelegramIds(ctx).indexOf(admin.telegramId)>=0,JSON.stringify(p)]);
    if(!committed) return failure('unavailable','Review result unavailable. Retry the same operation.');return JSON.stringify(committed);
  }catch(error){logger.warn('Fair-play operation acknowledgement unavailable: '+error);return failure('unavailable','Review result unavailable. Retry the same operation.');}
}

// At most 100 discovery rows, 20 sources and 10 subjects per worker invocation.
// Global and per-row leases recover abandoned work without an in-memory cursor.
export function scanFairPlay(nk:nkruntime.Nakama,logger:nkruntime.Logger,deadlineMs=Date.now()+3000):any {
  var token=nk.uuidv4(),claimed=rows(nk,`UPDATE fair_play_worker SET lease_token=$1::uuid,lease_until=now()+interval '60 seconds',last_started_at=now()
    WHERE id AND (lease_until IS NULL OR lease_until<now()) RETURNING id`,[token]);
  if(!claimed.length) return {busy:true,processed:0,analyzed:0};
  var processed=0,analyzed=0,failures=0;
  try{
    var woken=value(nk,'SELECT fair_play_wake_monitoring(20) AS value');
    value(nk,'SELECT fair_play_discover(100) AS value');
    while(processed<20 && Date.now()<deadlineMs){
      var sourceToken=nk.uuidv4(),next=rows(nk,`WITH candidate AS (SELECT match_id FROM fair_play_sources WHERE state NOT IN ('done','excluded')
        AND retry_at<=now() ORDER BY retry_at,match_id LIMIT 1 FOR UPDATE SKIP LOCKED)
        UPDATE fair_play_sources s SET lease_token=$1::uuid,retry_at=now()+interval '60 seconds',attempts=attempts+1
        FROM candidate c WHERE s.match_id=c.match_id RETURNING s.match_id`,[sourceToken]);
      if(!next.length) break;
      var id=next[0].match_id;processed++;
      try{
        var source=rows(nk,'SELECT input::text AS input,result::text AS result,completed FROM accepted_match_results WHERE match_id=$1',[id])[0];
        if(!source || !source.completed) throw new Error('completion_unavailable');
        var input=json(source.input),result=json(source.result),ids=Object.keys(input.state?.players || {});
        var accounts=ids.length && ids.every(function(i){return UUID.test(i);})?rows(nk,
          `SELECT id::text,username,display_name,
            to_char(create_time AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS create_time,
            metadata::text FROM users WHERE id=ANY($1::uuid[])`,[ids]):[];
        accounts.forEach(function(a){a.metadata=json(a.metadata);});
        var receiptRows=ids.length && ids.every(function(i){return UUID.test(i);})?nk.storageRead(ids.map(function(i){return {collection:'effect_receipts',key:'ranked:'+id,userId:i};})):[];
        var receipts:{[id:string]:any}={};receiptRows.forEach(function(r){receipts[r.userId]=r.value;});
        var normalized=buildFairPlayFacts(id,input,result,accounts,receipts);
        value(nk,'SELECT fair_play_commit_source($1,$2::uuid,$3::jsonb,$4,$5) AS value',[id,sourceToken,JSON.stringify(normalized.facts),normalized.state,normalized.reason]);
      }catch(error){
        failures++;logger.warn('Fair-play source deferred ['+id+']: '+error);
        value(nk,'SELECT fair_play_commit_source($1,$2::uuid,$3::jsonb,$4,$5) AS value',[id,sourceToken,'[]','error','invalid_or_unavailable_source']);
      }
    }
    // Initial discovery must finish before ratios are meaningful. Pending
    // receipts for a subject defer its entire analysis rather than count as zero.
    var backfill=rows(nk,'SELECT backfill_finished FROM fair_play_worker WHERE id')[0];
    while(backfill.backfill_finished && analyzed<10 && Date.now()<deadlineMs){
      var subjectToken=nk.uuidv4(),work=rows(nk,`WITH candidate AS (SELECT user_id FROM fair_play_subject_work WHERE retry_at<=now()
        ORDER BY retry_at,user_id LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE fair_play_subject_work w
        SET lease_token=$1::uuid,claimed_generation=generation,retry_at=now()+interval '60 seconds',attempts=attempts+1
        FROM candidate c WHERE w.user_id=c.user_id RETURNING w.user_id::text AS user_id,w.claimed_generation`,[subjectToken]);
      if(!work.length) break;
      var userId=work[0].user_id;analyzed++;
      try{
        var pending=rows(nk,`SELECT 1 FROM fair_play_sources s JOIN accepted_match_results r ON r.match_id=s.match_id
          WHERE s.state NOT IN ('done','excluded') AND r.input->'state'->'players' ? $1 LIMIT 1`,[userId]);
        if(pending.length){nk.sqlExec("UPDATE fair_play_subject_work SET lease_token=NULL,retry_at=now()+interval '2 minutes',error_code='pending_receipts' WHERE user_id=$1::uuid AND lease_token=$2::uuid",[userId,subjectToken]);continue;}
        var facts=rows(nk,`SELECT fact::text AS value FROM fair_play_facts WHERE user_id=$1::uuid AND completed_at>=now()-interval '7 days'
          ORDER BY completed_at DESC,match_id DESC LIMIT $2`,[userId,FAIR_PLAY_MAX_FACTS+1]).map(function(r){return json(r.value);});
        if(facts.length>FAIR_PLAY_MAX_FACTS){nk.sqlExec("UPDATE fair_play_subject_work SET lease_token=NULL,retry_at=now()+interval '1 hour',error_code='facts_truncated' WHERE user_id=$1::uuid AND lease_token=$2::uuid",[userId,subjectToken]);continue;}
        var active=rows(nk,"SELECT id FROM fair_play_cases WHERE user_id=$1::uuid AND detector_family=$2 AND status<>'closed' LIMIT 1",[userId,FAIR_PLAY_FAMILY]);
        var evidence=detectFairPlay(facts,Date.now(),false,active.length>0);
        if(evidence){
          var fingerprint=nk.sha256Hash(JSON.stringify({version:FAIR_PLAY_VERSION,matches:evidence.matches.map(function(f:any){return f.matchId;}).sort()}));
          value(nk,'SELECT to_json(fair_play_publish_work($1::uuid,$2,$3,$4,$5::jsonb,$6::uuid,$7::bigint))::text AS value',
            [userId,FAIR_PLAY_FAMILY,FAIR_PLAY_VERSION,fingerprint,JSON.stringify(evidence),subjectToken,work[0].claimed_generation]);
        }
        nk.sqlExec('DELETE FROM fair_play_subject_work WHERE user_id=$1::uuid AND lease_token=$2::uuid AND generation=claimed_generation',[userId,subjectToken]);
        nk.sqlExec('UPDATE fair_play_subject_work SET lease_token=NULL,retry_at=now(),error_code=NULL WHERE user_id=$1::uuid AND lease_token=$2::uuid',[userId,subjectToken]);
      }catch(error){
        failures++;logger.warn('Fair-play subject deferred: '+error);
        nk.sqlExec("UPDATE fair_play_subject_work SET lease_token=NULL,retry_at=now()+interval '2 minutes',error_code='analysis_unavailable' WHERE user_id=$1::uuid AND lease_token=$2::uuid",[userId,subjectToken]);
      }
    }
    nk.sqlExec('UPDATE fair_play_worker SET last_success_at=now(),last_error=NULL,lease_token=NULL,lease_until=NULL WHERE id AND lease_token=$1::uuid',[token]);
    return {busy:false,processed:processed,analyzed:analyzed,failures:failures,woken:woken,health:value(nk,'SELECT fair_play_health()::text AS value')};
  }catch(error){
    nk.sqlExec('UPDATE fair_play_worker SET last_error=$2,lease_token=NULL,lease_until=NULL WHERE id AND lease_token=$1::uuid',[token,'worker_unavailable']);throw error;
  }
}
export function rpcCronFairPlayScan(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireServiceRpcAuth(ctx);var p=request(payload);only(p,[]);return JSON.stringify(scanFairPlay(nk,logger));
}
