import { ChampionshipConfig, createDefaultOnlineChampionshipSettings, onlineChampionshipIssues } from '../../shared/championship';
import { requireAdminCapability } from '../admin';
import { enrichSeasonRows } from './queries';
import { requireSeasonUser, seasonId, seasonJson, seasonLimit, seasonReason, seasonRequest, seasonRevision, seasonRows, seasonSql } from './db';

function auth(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,cap:string):string {
  requireAdminCapability(ctx,nk,logger,cap);return requireSeasonUser(ctx);
}
function canonical(v:any):any {
  if(Array.isArray(v))return v.map(canonical);
  if(v&&typeof v==='object'){var r:any={};Object.keys(v).sort().forEach(function(k){if(v[k]!==undefined)r[k]=canonical(v[k]);});return r;}
  return v;
}
function write(nk:nkruntime.Nakama,actor:string,r:any,action:string):string {
  var sid=seasonId(r.seasonId),op=seasonId(r.operationId),revision=seasonRevision(r.expectedRevision);
  var runtimes=action==='cancel'?seasonRows(nk.sqlQuery(`SELECT m.nakama_match_id FROM tournament_matches m JOIN season_championships c ON c.tournament_id=m.tournament_id
    WHERE c.season_id=$1 AND m.status='in_progress' AND m.nakama_match_id IS NOT NULL`,[sid])):[];
  var result=seasonSql(nk,'SELECT season_championship_mutate($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::jsonb,$7)::text AS result',
    [actor,op,sid,revision,action,JSON.stringify(r),nk.sha256Hash(JSON.stringify(canonical(r)))]);
  runtimes.forEach(function(row){try{nk.matchSignal(row.nakama_match_id,'cancel_tournament');}catch(_){/* Runtime ownership checks recover a missed signal. */}});
  return JSON.stringify(result);
}
function localized(v:any,name:string,max:number):void {
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(function(k){return k!=='en'&&k!=='uz';})
    ||['en','uz'].some(function(k){return typeof v[k]!=='string'||v[k].length>max||/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v[k]);}))throw new Error('Invalid '+name);
}
export function validateChampionshipConfig(v:any):asserts v is ChampionshipConfig {
  var keys=['schemaVersion','capacity','title','description','eventStartsAtMs','eventEndsAtMs','timezone','venue','address','attendanceInstructions','rules','rsvpDeadlineMs','tiePolicy','prizes'];
  if(!v||typeof v!=='object'||Array.isArray(v)||keys.some(function(k){return v[k]===undefined;})||Object.keys(v).some(function(k){return keys.indexOf(k)<0&&k!=='delivery'&&k!=='online';}))throw new Error('Invalid championship configuration');
  if(v.delivery!==undefined&&v.delivery!=='online'&&v.delivery!=='in_person')throw new Error('Invalid championship delivery');
  if(v.delivery==='online') {
    var online=v.online;
    var onlineKeys=Object.keys(createDefaultOnlineChampionshipSettings()).concat(['topicKey','questionPoolIds']);
    if(!online||typeof online!=='object'||Array.isArray(online)||Object.keys(online).some(function(k){return onlineKeys.indexOf(k)<0;})||onlineChampionshipIssues(v).length)throw new Error('Invalid online final settings');
  } else if(v.online!==undefined)throw new Error('Online settings require an online championship');
  if(v.schemaVersion!==1||v.tiePolicy!=='rating_qualifying_games_opponents_rated_games_user_id'||!Number.isInteger(v.capacity)||v.capacity<1||v.capacity>1000)throw new Error('Invalid championship capacity or cutoff rule');
  if(!Number.isSafeInteger(v.eventStartsAtMs)||v.eventStartsAtMs<=0||v.eventStartsAtMs>4102444800000||!Number.isSafeInteger(v.rsvpDeadlineMs)||v.rsvpDeadlineMs<=0||v.rsvpDeadlineMs>=v.eventStartsAtMs
    ||v.eventEndsAtMs!==null&&(!Number.isSafeInteger(v.eventEndsAtMs)||v.eventEndsAtMs<=v.eventStartsAtMs||v.eventEndsAtMs>4102444800000))throw new Error('Invalid championship dates');
  if(typeof v.timezone!=='string'||v.timezone.length>100||!/^[a-zA-Z0-9_+\-/]+$/.test(v.timezone))throw new Error('Invalid championship timezone');
  ['title','description','venue','address','attendanceInstructions','rules'].forEach(function(k){localized(v[k],k,5000);});
  if(!Array.isArray(v.prizes)||v.prizes.length>50)throw new Error('Invalid championship prizes');
  var ids:{[id:string]:boolean}={};v.prizes.forEach(function(p:any){
    if(!p||typeof p!=='object'||Object.keys(p).some(function(k){return ['id','name','description','maximumPlace'].indexOf(k)<0;})||typeof p.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(p.id)||ids[p.id]
      ||!Number.isInteger(p.maximumPlace)||p.maximumPlace<1||p.maximumPlace>1000)throw new Error('Invalid championship prize');
    ids[p.id]=true;localized(p.name,'prize name',5000);localized(p.description,'prize description',5000);
  });
}
function overview(nk:nkruntime.Nakama,sid:string,user:string,admin:boolean):string {
  var value=seasonSql(nk,'SELECT season_championship_overview($1::uuid,$2::uuid,$3)::text AS result',[sid,user,admin]);
  if(value.own)value.own=enrichSeasonRows(nk,user,[value.own])[0];return JSON.stringify(value);
}
export function rpcGetSeasonChampionshipV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),r=seasonRequest(payload,['seasonId']);return overview(nk,seasonId(r.seasonId),user,false);
}
export function rpcListOwnChampionshipHonorsV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),r=seasonRequest(payload,['cursor','limit']),limit=seasonLimit(r.limit),cursor=r.cursor===undefined?9007199254740991:numericCursor(r.cursor);
  var rows=seasonRows(nk.sqlQuery(`SELECT h.id,jsonb_build_object('kind',h.kind,'earnedAtMs',season_ms(h.earned_at),'seasonId',c.season_id,'championshipId',c.id,
    'seasonNumber',s.season_number,'seasonName',season_rules(s.id)->'name','eventTitle',c.config->'title')::text AS document
    FROM season_championship_honors h JOIN season_championships c ON c.id=h.championship_id JOIN seasons s ON s.id=c.season_id
    JOIN season_championship_candidates a ON a.championship_id=c.id AND a.user_id=h.user_id
    WHERE h.user_id=$1::uuid AND h.id<$2 AND a.review<>'disqualified' AND c.state<>'cancelled' AND(c.state='completed' OR c.outcome_revision=s.outcome_revision)
    ORDER BY h.id DESC LIMIT $3`,[user,cursor,limit+1]));
  return JSON.stringify({schemaVersion:1,honors:rows.slice(0,limit).map(function(x){return seasonJson(x.document);}),nextCursor:rows.length>limit?String(rows[limit-1].id):null,serverNowMs:Date.now()});
}
export function rpcRespondSeasonChampionshipV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=requireSeasonUser(ctx),r=seasonRequest(payload,['seasonId','expectedRevision','operationId','response']);
  if(r.response!=='accept'&&r.response!=='decline')throw new Error('Invalid invitation response');return write(nk,actor,r,'respond');
}
export function rpcAdminGetSeasonChampionshipV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.view'),r=seasonRequest(payload,['seasonId']);return overview(nk,seasonId(r.seasonId),actor,true);
}
export function rpcAdminSaveSeasonChampionshipV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.edit_drafts'),r=seasonRequest(payload,['seasonId','expectedRevision','operationId','config','reason']);
  validateChampionshipConfig(r.config);r.reason=seasonReason(r.reason);return write(nk,actor,r,'save');
}
export function rpcAdminOperateSeasonChampionshipV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var r=seasonRequest(payload,['seasonId','expectedRevision','operationId','operation','reason','results','expectedSourceRevision']);
  var caps:{[key:string]:string}={publish:'seasons.publish',qualify:'seasons.operate',open_check_in:'seasons.operate',expire_invitations:'seasons.operate',publish_results:'seasons.operate',sync_online_results:'seasons.operate',publish_frozen_results:'seasons.review',cancel:'seasons.cancel'};
  if(!caps[r.operation])throw new Error('Unsupported championship operation');var actor=auth(ctx,logger,nk,caps[r.operation]);r.reason=seasonReason(r.reason);
  if(r.operation==='publish_frozen_results'){
    auth(ctx,logger,nk,'seasons.operate');
    if(seasonRevision(r.expectedSourceRevision)<1)throw new Error('Invalid source outcome revision');
  }else if(r.expectedSourceRevision!==undefined)throw new Error('Source revision is only accepted when reviewing frozen results');
  if(r.operation==='publish_results'){
    if(!Array.isArray(r.results)||r.results.length<1||r.results.length>1000)throw new Error('Invalid championship results');
    var users:{[key:string]:boolean}={},places:{[key:string]:boolean}={};
    r.results.forEach(function(x:any){if(!x||typeof x!=='object'||Object.keys(x).some(function(k){return ['userId','place','note'].indexOf(k)<0;}))throw new Error('Invalid championship finish');
      seasonId(x.userId);if(users[x.userId]||!Number.isInteger(x.place)||x.place<1||x.place>1000||places[String(x.place)]||x.note!==undefined&&(typeof x.note!=='string'||x.note.length>1000||/[<>\u0000-\u001f]/.test(x.note)))throw new Error('Invalid or duplicate championship finish');users[x.userId]=true;places[String(x.place)]=true;});
  }else if(r.results!==undefined)throw new Error('Results are only accepted when publishing finishes');
  return write(nk,actor,r,r.operation);
}
export function rpcAdminReviewSeasonChampionshipCandidateV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.review'),r=seasonRequest(payload,['seasonId','userId','expectedRevision','operationId','decision','reason']);
  seasonId(r.userId);r.reason=seasonReason(r.reason);if(r.decision!=='verified'&&r.decision!=='disqualified')throw new Error('Invalid championship review decision');return write(nk,actor,r,'review');
}
export function rpcAdminCheckInSeasonChampionshipV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.operate'),r=seasonRequest(payload,['seasonId','userId','expectedRevision','operationId','reason']);seasonId(r.userId);r.reason=seasonReason(r.reason);return write(nk,actor,r,'check_in');
}
export function rpcAdminRecordSeasonChampionshipFulfillmentV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.operate'),r=seasonRequest(payload,['seasonId','fulfillmentId','expectedRevision','operationId','state','reason']);
  seasonId(r.fulfillmentId);r.reason=seasonReason(r.reason);if(r.state!=='fulfilled'&&r.state!=='unclaimed')throw new Error('Invalid fulfillment state');return write(nk,actor,r,'fulfill');
}
function numericCursor(v:any):number {
  if(v===undefined||v===null)return 0;if(typeof v!=='string'||!/^\d{1,15}$/.test(v)||!Number.isSafeInteger(Number(v)))throw new Error('Invalid championship cursor');return Number(v);
}
export function rpcAdminListSeasonChampionshipCandidatesV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var actor=auth(ctx,logger,nk,'seasons.review'),r=seasonRequest(payload,['seasonId','cursor','limit','review','invitation']),sid=seasonId(r.seasonId),limit=seasonLimit(r.limit),cursor=numericCursor(r.cursor);
  if(r.review!==undefined&&['pending','verified','disqualified'].indexOf(r.review)<0)throw new Error('Invalid review filter');
  if(r.invitation!==undefined&&['none','review_pending','waitlisted','invited','accepted','declined','expired','checked_in','disqualified'].indexOf(r.invitation)<0)throw new Error('Invalid invitation filter');
  var rows=seasonRows(nk.sqlQuery(`SELECT a.qualification_order,season_championship_candidate_json(a)::text AS document FROM season_championship_candidates a JOIN season_championships c ON c.id=a.championship_id
    WHERE c.season_id=$1::uuid AND a.qualification_order>$2 AND($3::text IS NULL OR a.review=$3) AND($4::text IS NULL OR a.invitation=$4) ORDER BY a.qualification_order LIMIT $5`,[sid,cursor,r.review||null,r.invitation||null,limit+1]));
  return JSON.stringify({candidates:enrichSeasonRows(nk,actor,rows.slice(0,limit).map(function(x){return seasonJson(x.document);})),nextCursor:rows.length>limit?String(rows[limit-1].qualification_order):null});
}
export function rpcListSeasonChampionshipResultsV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  var user=requireSeasonUser(ctx),r=seasonRequest(payload,['seasonId','cursor','limit']),sid=seasonId(r.seasonId),limit=seasonLimit(r.limit),place=0;
  var rows=seasonRows(nk.sqlQuery("SELECT id,state,results_revision FROM season_championships WHERE season_id=$1::uuid AND state<>'draft'",[sid]));
  var c=rows[0];if(!c||c.state!=='completed')return JSON.stringify({schemaVersion:1,championshipId:c?c.id:null,seasonId:sid,revision:0,results:[],nextCursor:null,serverNowMs:Date.now()});
  if(r.cursor!==undefined){if(typeof r.cursor!=='string')throw new Error('Invalid result cursor');var parts=r.cursor.split(':');if(parts.length!==2||numericCursor(parts[0])!==Number(c.results_revision))throw new Error('CHAMPIONSHIP_CURSOR_STALE');place=numericCursor(parts[1]);}
  var resultRows=seasonRows(nk.sqlQuery(`SELECT r.place,jsonb_build_object('userId',r.user_id,'displayName','Player','avatarUrl','','place',r.place,'note',r.note,'honors',season_championship_honors_json(r.championship_id,r.user_id))::text AS document
    FROM season_championship_results r WHERE championship_id=$1::uuid AND place>$2 ORDER BY place LIMIT $3`,[c.id,place,limit+1]));
  return JSON.stringify({schemaVersion:1,championshipId:c.id,seasonId:sid,revision:Number(c.results_revision),results:enrichSeasonRows(nk,user,resultRows.slice(0,limit).map(function(x){return seasonJson(x.document);})),
    nextCursor:resultRows.length>limit?c.results_revision+':'+resultRows[limit-1].place:null,serverNowMs:Date.now()});
}
export function rpcAdminListSeasonChampionshipFulfillmentsV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.operate');var r=seasonRequest(payload,['seasonId','cursor','limit']),limit=seasonLimit(r.limit),sid=seasonId(r.seasonId);
  var rows=seasonRows(nk.sqlQuery(`SELECT f.id,jsonb_build_object('id',f.id,'userId',f.user_id,'prize',f.prize,'state',f.state,'revision',f.revision,'reason',f.reason,'recordedAtMs',season_ms(f.recorded_at))::text AS document
    FROM season_championship_fulfillments f JOIN season_championships c ON c.id=f.championship_id WHERE c.season_id=$1::uuid AND($2::uuid IS NULL OR f.id>$2::uuid) ORDER BY f.id LIMIT $3`,[sid,r.cursor?seasonId(r.cursor):null,limit+1]));
  return JSON.stringify({fulfillments:rows.slice(0,limit).map(function(x){return seasonJson(x.document);}),nextCursor:rows.length>limit?rows[limit-1].id:null});
}
export function rpcAdminListSeasonChampionshipAuditV1(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  auth(ctx,logger,nk,'seasons.audit');var r=seasonRequest(payload,['seasonId','cursor','limit']),limit=seasonLimit(r.limit),cursor=r.cursor===undefined?9007199254740991:numericCursor(r.cursor);
  var rows=seasonRows(nk.sqlQuery(`SELECT id,jsonb_build_object('id',id,'operationId',operation_id,'actorId',actor_id,'action',action,'reason',reason,'createdAtMs',season_ms(created_at),'before',before_data,'after',after_data)::text AS document
    FROM season_championship_audit WHERE season_id=$1::uuid AND id<$2 ORDER BY id DESC LIMIT $3`,[seasonId(r.seasonId),cursor,limit+1]));
  return JSON.stringify({audit:rows.slice(0,limit).map(function(x){return seasonJson(x.document);}),nextCursor:rows.length>limit?String(rows[limit-1].id):null});
}
