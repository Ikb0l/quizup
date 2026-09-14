import { requireAdminCapability } from '../admin';
import { validateProgressionCatalogue } from './catalogue';
import {
  getProgressionCatalogue, getProgressionSnapshot, getProgressionTopics, getProgressionAchievements,
  getProgressionRewards, listProgressionReceipts, reconcileProgression,
} from './service';

type NK = nkruntime.Nakama;
type Context = nkruntime.Context;
type Logger = nkruntime.Logger;
function object(value: any): any {
  if (typeof value === 'string') return JSON.parse(value);
  if (Array.isArray(value)) return JSON.parse(decodeURIComponent(value.map(function (v) { return '%' + ('0' + Number(v).toString(16)).slice(-2); }).join('')));
  return value;
}
function query(nk: NK, sql: string, params: any[] = []): any[] {
  var rows = nk.sqlQuery(sql, params); return Array.isArray(rows) ? rows : [];
}
function scalar(nk: NK, sql: string, params: any[]): any {
  var rows = query(nk, 'SELECT result::text AS result FROM (' + sql + ') AS progression_scalar', params); if (!rows.length) throw new Error('Progression result unavailable');
  return object(rows[0].result);
}
function integer(value: any, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error('Invalid ' + label);
  return value;
}
function number(value: any): number {
  var n = Number(value); if (!Number.isSafeInteger(n)) throw new Error('Progression value outside supported range'); return n;
}
function id(value: any, label: string): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new Error('Invalid ' + label);
  return value;
}
function text(value: any, label: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Invalid ' + label); return value.trim();
}
function request(payload: string): any {
  if (payload && payload.length > 200000) throw new Error('Progression request is too large');
  var p = JSON.parse(payload || '{}'); if (!p || Array.isArray(p) || typeof p !== 'object') throw new Error('Expected an object'); return p;
}
function mutation(p: any): void {
  var value = text(p.requestId, 'request ID', 100); if (value.length < 8) throw new Error('Invalid request ID');
}
function auth(ctx: Context, nk: NK, logger: Logger, capability: string): void {
  requireAdminCapability(ctx, nk, logger, capability);
  // Unlike compatibility-era admin authentication, progression fails closed if a live ban lookup fails.
  var bans = query(nk, 'SELECT id FROM user_bans WHERE user_id=$1::uuid AND is_active=true AND (is_permanent=true OR expires_at>now()) LIMIT 1', [ctx.userId]);
  if (bans.length) throw new Error('Admin access has been revoked');
}
/** Shared deployed evaluator validates catalogue identity, copy, ranges and immutable thresholds. */
export function validateAdminProgressionCatalogue(candidate: any, current: any): any {
  return validateProgressionCatalogue(candidate,current);
}
function control(nk: NK): any {
  var rows = query(nk, 'SELECT * FROM progression_control WHERE singleton=true');
  if (!rows.length) throw new Error('Progression migrations have not been installed'); var c = rows[0];
  return { epochId: c.epoch_id, revision: number(c.revision), rulesVersion: c.rules_version, catalogueVersion: c.catalogue_version,
    captureEnabled: c.capture_enabled, applyEnabled: c.apply_enabled, uiEnabled: c.ui_enabled,
    notificationsEnabled: c.notifications_enabled, cohortPercent: number(c.cohort_percent), startsAt: c.starts_at || null,
    scheduled: c.scheduled_at ? { rulesVersion: c.scheduled_rules_version, catalogueVersion: c.scheduled_catalogue_version, activatesAt: c.scheduled_at } : null };
}
export function rpcAdminProgressionOverview(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  auth(ctx, nk, logger, 'progression.view'); var p=request(payload);
  var activeCatalogue=getProgressionCatalogue(nk); var c = control(nk); var epoch = [c.epochId];
  var metrics = query(nk, `SELECT
    (SELECT count(*) FROM progression_accounts WHERE epoch_id=$1 AND enrolled) AS players,
    (SELECT coalesce(sum(xp),0) FROM progression_accounts WHERE epoch_id=$1) AS total_xp,
    count(*) FILTER(WHERE status='pending') AS pending,
    count(*) FILTER(WHERE status='review_required') AS review_required,
    coalesce(sum(greatest(attempts-CASE WHEN status IN ('applied','ineligible') AND applied_at IS NOT NULL THEN 1 ELSE 0 END,0)),0) AS failed_attempts,
    count(*) FILTER(WHERE source_kind='admin_correction' AND completed_at_ms>extract(epoch FROM now()-interval '24 hours')*1000) AS corrections,
    floor(extract(epoch FROM now())-min(completed_at_ms) FILTER(WHERE status='pending')/1000.0) AS oldest,
    (SELECT count(*) FROM progression_delivery_outbox WHERE epoch_id=$1 AND delivered_at IS NULL) AS outbox
    FROM progression_sources WHERE epoch_id=$1`, epoch)[0];
  var modes = query(nk, `SELECT coalesce(facts->>'mode',source_kind) AS mode,count(*) AS sources,
    coalesce(sum((receipt->'overall'->>'delta')::bigint),0) AS xp FROM progression_sources
    WHERE epoch_id=$1 AND status='applied' GROUP BY 1 ORDER BY 1`, epoch);
  var releases = query(nk, 'SELECT rules_version,catalogue_version,hash,published_at,activates_at FROM progression_releases ORDER BY published_at DESC LIMIT 20');
  var drafts = query(nk, 'SELECT id,name,revision,updated_at,catalogue::text AS catalogue FROM progression_release_drafts ORDER BY updated_at DESC LIMIT 20');
  var diagnostics = scalar(nk, `SELECT progression_admin_diagnostics($1::text,100,$2::uuid) AS result`, [c.epochId,p.diagnosticsCursor ? id(p.diagnosticsCursor,'diagnostics cursor') : null]);
  return JSON.stringify({ control: c, catalogue: activeCatalogue,
    metrics: { players: number(metrics.players), totalXp: number(metrics.total_xp), pending: number(metrics.pending), reviewRequired: number(metrics.review_required), failedAttempts: number(metrics.failed_attempts),
      corrections24h: number(metrics.corrections), oldestPendingSeconds: metrics.oldest === null ? null : Math.max(0,number(metrics.oldest)), outboxPending: number(metrics.outbox) },
    modes: modes.map(function (r) { return { mode: r.mode, sources: number(r.sources), xp: number(r.xp) }; }),
    releases: releases.map(function (r) { return { rulesVersion: r.rules_version, catalogueVersion: r.catalogue_version, hash: r.hash, publishedAt: r.published_at, activatesAt: r.activates_at || null }; }),
    drafts: drafts.map(function (r) { return { id: r.id, name: r.name, revision: number(r.revision), updatedAt: r.updated_at, catalogue: object(r.catalogue) }; }), diagnostics: diagnostics });
}
export function rpcAdminProgressionPlayer(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  auth(ctx, nk, logger, 'progression.view'); var p = request(payload); var userId = id(p.userId, 'player ID');
  var users = query(nk, 'SELECT id,username,display_name FROM users WHERE id=$1::uuid', [userId]);
  if (!users.length) throw new Error('Player not found');
  return JSON.stringify({ user: { id: userId, username: users[0].username || '', displayName: users[0].display_name || users[0].username || userId },
    snapshot: getProgressionSnapshot(nk,userId), topics: getProgressionTopics(nk,userId), achievements: getProgressionAchievements(nk,userId),
    rewards: getProgressionRewards(nk,userId), receipts: listProgressionReceipts(nk,userId,{ cursor: p.cursor, limit: p.limit === undefined ? 20 : integer(p.limit,'limit',1,50) }) });
}
export function rpcAdminProgressionSources(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  auth(ctx, nk, logger, 'progression.view'); var p = request(payload); var c = control(nk);
  var limit = p.limit === undefined ? 25 : integer(p.limit,'limit',1,100);
  var status = p.status || 'pending'; if (['all','pending','review_required','applied','ineligible'].indexOf(status) === -1) throw new Error('Invalid source status');
  var cursor = p.cursor ? JSON.parse(text(p.cursor,'cursor',200)) : null;
  if (cursor) { integer(cursor.completedAtMs,'cursor time',0,Number.MAX_SAFE_INTEGER); id(cursor.id,'cursor ID'); }
  var rows = query(nk, `SELECT s.id,s.user_id,s.status,s.source_kind,s.match_id,s.sequence,s.attempts,s.completed_at_ms,s.next_attempt_at,s.last_error,s.invalidated,coalesce(s.facts->>'mode',s.source_kind) AS mode,progression_source_receipt(s)::text AS receipt,
    (SELECT b.id FROM progression_sources b WHERE b.epoch_id=s.epoch_id AND b.user_id=s.user_id AND b.sequence<s.sequence AND b.status IN ('pending','review_required') ORDER BY b.sequence LIMIT 1) AS blocking_source_id
    FROM progression_sources s WHERE s.epoch_id=$1 AND ($2='all' OR s.status=$2) AND ($3::uuid IS NULL OR s.user_id=$3::uuid)
    AND ($4::bigint IS NULL OR (s.completed_at_ms,s.id)<($4::bigint,$5::uuid))
    ORDER BY s.completed_at_ms DESC,s.id DESC LIMIT $6`, [c.epochId,status,p.userId ? id(p.userId,'player ID') : null,cursor ? cursor.completedAtMs : null,cursor ? cursor.id : null,limit+1]);
  var more = rows.length>limit; rows=rows.slice(0,limit);
  var items = rows.map(function (r) { return { id:r.id,userId:r.user_id,status:r.status,sourceKind:r.source_kind,mode:r.mode,
    matchId:r.match_id||null,sequence:number(r.sequence),attempts:number(r.attempts),completedAtMs:number(r.completed_at_ms),nextAttemptAt:r.next_attempt_at||null,
    errorClass:r.last_error ? 'application_failed' : null,blockingSourceId:r.blocking_source_id||null,invalidated:!!r.invalidated,receipt:r.receipt ? object(r.receipt) : null }; });
  var last=items[items.length-1]; return JSON.stringify({items:items,nextCursor:more ? JSON.stringify({completedAtMs:last.completedAtMs,id:last.id}):null});
}
export function rpcAdminProgressionDraftSave(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  auth(ctx,nk,logger,'progression.configure'); var p=request(payload); mutation(p); id(p.id,'draft ID'); text(p.name,'draft name',100); integer(p.expectedRevision,'draft revision',0,Number.MAX_SAFE_INTEGER);
  var previous=query(nk,'SELECT 1 FROM progression_admin_requests WHERE actor_id=$1::uuid AND request_id=$2',[ctx.userId,p.requestId]);
  if(!previous.length) validateAdminProgressionCatalogue(p.catalogue,getProgressionCatalogue(nk));
  return JSON.stringify(scalar(nk,'SELECT progression_save_draft($1::uuid,$2::jsonb) AS result',[ctx.userId,JSON.stringify(p)]));
}
function examples(catalogue: any): any[] {
  var r=catalogue.rules;
  return [{label:'Ranked win · 7 attempts, 5 correct',n:7,correct:5,m:1,win:true},{label:'Ranked loss · 7 attempts, 5 correct',n:7,correct:5,m:1,win:false},
    {label:'Practice · 7 attempts, 5 correct',n:7,correct:5,m:r.secondaryMultiplier,win:false},{label:'Practice · 30 attempts, 20 correct',n:30,correct:20,m:r.secondaryMultiplier,win:false}].map(function(e){
      var q=e.correct*Math.floor((r.attemptXp+r.correctXp)*e.m)+(e.n-e.correct)*Math.floor(r.attemptXp*e.m);
      return {label:e.label,topicXp:q,overallXp:q+Math.floor(r.completionPerQuestion*Math.min(e.n,r.completionQuestionCap)*e.m)+(e.win?r.winXp:0)};
    });
}
export function rpcAdminProgressionPreview(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  var p=request(payload); auth(ctx,nk,logger,p.kind==='correction'?'progression.correct':'progression.configure');
  integer(p.expectedRevision,'revision',0,Number.MAX_SAFE_INTEGER);
  if (p.kind==='correction') {
    validateCorrection(p); p.preview=true;
    var correction=scalar(nk,'SELECT progression_correct_source($1::uuid,$2::jsonb) AS result',[ctx.userId,JSON.stringify(p)]);
    return JSON.stringify(Object.assign({},correction,{valid:true,expectedRevision:p.expectedRevision}));
  }
  if(text(p.reason,'publication reason',1000).length<5) throw new Error('Publication reason must be at least five characters');
  if (p.catalogue) validateAdminProgressionCatalogue(p.catalogue,getProgressionCatalogue(nk));
  p.preview=true;
  var result=scalar(nk,'SELECT progression_publish_release($1::uuid,$2::jsonb) AS result',[ctx.userId,JSON.stringify(p)]);
  var cat=p.catalogue||getProgressionCatalogue(nk);
  return JSON.stringify(Object.assign({},result,{valid:true,expectedRevision:p.expectedRevision,catalogue:cat,examples:examples(cat)}));
}
export function rpcAdminProgressionPublish(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  auth(ctx,nk,logger,'progression.configure'); var p=request(payload); mutation(p); integer(p.expectedRevision,'revision',0,Number.MAX_SAFE_INTEGER);
  if(text(p.reason,'publication reason',1000).length<5) throw new Error('Publication reason must be at least five characters');
  var previous=query(nk,'SELECT 1 FROM progression_mutations WHERE actor_id=$1::uuid AND request_id=$2',[ctx.userId,p.requestId]);
  if(p.catalogue && !previous.length) validateAdminProgressionCatalogue(p.catalogue,getProgressionCatalogue(nk));
  p.preview=false;
  return JSON.stringify(scalar(nk,'SELECT progression_publish_release($1::uuid,$2::jsonb) AS result',[ctx.userId,JSON.stringify(p)]));
}
function validateCorrection(p:any):void {
  if(p.operation==='invalidate') id(p.sourceId,'source ID');
  else if(p.operation==='grant') {id(p.userId,'player ID');integer(p.overallDelta,'grant XP',1,10000);}
  else throw new Error('Unsupported correction operation');
  if(text(p.reason,'correction reason',1000).length<5) throw new Error('Correction reason must be at least five characters'); integer(p.expectedRevision,'revision',0,Number.MAX_SAFE_INTEGER);
  if(p.topics!==undefined) {
    if(!Array.isArray(p.topics)||p.topics.length>20) throw new Error('Invalid topic allocation');
    var sum=0; var seen:{[key:string]:boolean}={};
    for(var topic of p.topics){id(topic.topicId,'topic ID');if(seen[topic.topicId])throw new Error('Duplicate topic allocation');seen[topic.topicId]=true;sum+=integer(topic.delta,'topic XP',0,10000);}
    if(p.operation==='grant' && sum>p.overallDelta)throw new Error('Topic allocation exceeds the overall grant');
  }
}
export function rpcAdminProgressionCorrect(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  auth(ctx,nk,logger,'progression.correct'); var p=request(payload); mutation(p); validateCorrection(p); text(p.previewHash,'preview hash',200); p.preview=false;
  return JSON.stringify(scalar(nk,'SELECT progression_correct_source($1::uuid,$2::jsonb) AS result',[ctx.userId,JSON.stringify(p)]));
}
export function rpcAdminProgressionRetry(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  auth(ctx,nk,logger,'progression.reconcile'); var p=request(payload); mutation(p); id(p.sourceId,'source ID');text(p.reason,'retry reason',1000);
  return JSON.stringify(scalar(nk,'SELECT progression_retry_source($1::uuid,$2::uuid,$3::text,$4::text) AS result',[ctx.userId,p.sourceId,p.requestId,p.reason]));
}
export function rpcAdminProgressionReconcile(ctx: Context, logger: Logger, nk: NK, payload: string): string {
  auth(ctx,nk,logger,'progression.reconcile'); var p=request(payload); mutation(p); text(p.reason,'reconciliation reason',1000);
  var limit=p.limit===undefined?25:integer(p.limit,'limit',1,100);
  var claim=scalar(nk,'SELECT progression_begin_admin_reconcile($1::uuid,$2::jsonb) AS result',[ctx.userId,JSON.stringify(p)]);
  if(!claim.execute) return JSON.stringify(claim.result);
  var outcome=reconcileProgression(nk,limit); var result=Object.assign({success:true,status:'complete'},outcome);
  return JSON.stringify(scalar(nk,'SELECT progression_finish_admin_reconcile($1::uuid,$2::text,$3::uuid,$4::jsonb) AS result',[ctx.userId,p.requestId,claim.leaseId,JSON.stringify(result)]));
}
