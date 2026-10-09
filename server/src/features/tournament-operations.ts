import { dispatchTournamentOperationsNotices } from '../main/tournament-operations-delivery';
import { requireAdmin } from '../main/admin';
import { runTournamentMaintenanceCycle } from '../main/tournament-advance';
import { decodeData } from '../main/utils';

function request(payload: string, allowed: string[]): any {
  var value: any;
  try { value = JSON.parse(payload || '{}'); } catch (_) { throw new Error('Invalid tournament operations request'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid tournament operations request');
  Object.keys(value).forEach(function(key) { if (allowed.indexOf(key) < 0) throw new Error('Unknown request field: ' + key); });
  return value;
}
function id(value: any): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new Error('Invalid tournament identity');
  return value;
}
function user(ctx: nkruntime.Context): string { if (!ctx.userId) throw new Error('Authentication required'); return ctx.userId; }
function canonical(value: any): any {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    var result: any = {};
    Object.keys(value).sort().forEach(function(key) { result[key] = canonical(value[key]); });
    return result;
  }
  return value;
}
const adminFields: { [action: string]: string[] } = {
  configure: ['policy'], archive: [], unarchive: [], hold_match: ['matchId'], release_match: ['matchId'],
  reschedule_match: ['matchId','opensAt','closesAt'], hold_round: ['windowId'], release_round: ['windowId'],
  reschedule_round: ['windowId','opensAt','closesAt'], hold_event: [], resume_event: ['extendMinutes','asOf','impactHash'],
  recover_outage: ['extendMinutes','asOf','impactHash'], staff: ['adminId','role','remove'], assign_case: ['caseId','adminId'],
  resolve_case: ['caseId','status'], announce: ['message','matchId','windowId'], template: ['name'], publish: [],
  resolve_reward: ['adjustmentId','status'], participant: ['participantId','status'], cancel: [],
  adjudicate: ['matchId','winnerSlot','player1Score','player2Score'], replay: ['matchId','scope','opensAt','closesAt','impactHash','acknowledgeReserve'],
};
const playerFields: { [action: string]: string[] } = {
  checkin: ['date'], withdraw: ['reason'], availability: ['windows'], open_case: ['matchId','kind','description','evidence'], case_note: ['caseId','body'],
};
function isZonedTimestamp(value: any): boolean {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}
export function validateOperationsData(action: string, data: any, player = false, preview = false): void {
  var allowed = (player ? playerFields : adminFields)[action];
  if (!allowed || !Object.prototype.hasOwnProperty.call(player ? playerFields : adminFields, action)) throw new Error('Unknown tournament operation');
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Operation data required');
  var optional = ['remove','acknowledgeReserve','player1Score','player2Score','evidence'];
  allowed.forEach(function(key) {
    if (optional.indexOf(key) >= 0 || preview && key === 'impactHash' || action === 'announce' && (key === 'matchId' || key === 'windowId')) return;
    if (data[key] === undefined || data[key] === null) throw new Error('Required operation field: ' + key);
  });
  Object.keys(data).forEach(function(key) {
    if (allowed.indexOf(key) < 0) throw new Error('Unknown operation field: ' + key);
    var value = data[key];
    if (/Id$/.test(key) && value != null) id(value);
    if (['opensAt','closesAt','asOf'].indexOf(key) >= 0 && !isZonedTimestamp(value)) throw new Error('An ISO timestamp with timezone is required');
    if (['remove','acknowledgeReserve'].indexOf(key) >= 0 && typeof value !== 'boolean') throw new Error('Invalid operation flag');
    if (['winnerSlot','player1Score','player2Score','extendMinutes'].indexOf(key) >= 0 && (!Number.isSafeInteger(value) || value < 0 || value > 1000000)) throw new Error('Invalid operation number');
    if (typeof value === 'string' && value.length > (['description','body'].indexOf(key) >= 0 ? 2000 : 1000)) throw new Error('Operation text is too long');
  });
  ['message','name','description','body','reason'].forEach(function(key) {
    if (data[key] !== undefined && typeof data[key] !== 'string') throw new Error('Operation text must be a string');
  });
  if (data.role !== undefined && ['scheduler','referee','results_manager'].indexOf(data.role) < 0) throw new Error('Unknown event role');
  if (data.kind !== undefined && ['technical','reschedule','dispute'].indexOf(data.kind) < 0) throw new Error('Unknown support request type');
  if (data.winnerSlot !== undefined && data.winnerSlot !== 1 && data.winnerSlot !== 2) throw new Error('Choose a winner slot');
  if (data.extendMinutes !== undefined && data.extendMinutes > 20160) throw new Error('Choose a deadline extension of 0–20160 minutes');
  if (data.impactHash !== undefined && (typeof data.impactHash !== 'string' || !/^[0-9a-f]{64}$/.test(data.impactHash))) throw new Error('A valid impact preview is required');
  if (data.scope !== undefined && ['recover','last_game','series','cascade'].indexOf(data.scope) < 0) throw new Error('Unknown replay scope');
  if (data.date !== undefined && (typeof data.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data.date))) throw new Error('Invalid check-in date');
  if (data.windows !== undefined) {
    if (!Array.isArray(data.windows) || data.windows.length > 30) throw new Error('Provide up to 30 availability windows');
    data.windows.forEach(function(w: any) {
      if (!w || typeof w !== 'object' || Array.isArray(w) || Object.keys(w).some(function(k) { return k !== 'startsAt' && k !== 'endsAt'; }) ||
        !isZonedTimestamp(w.startsAt) || !isZonedTimestamp(w.endsAt) || Date.parse(w.endsAt) <= Date.parse(w.startsAt) || Date.parse(w.endsAt) - Date.parse(w.startsAt) > 7 * 86400000) throw new Error('Invalid availability window; use ordered timestamps with timezone, up to seven days');
    });
  }
  if (data.evidence !== undefined && (!Array.isArray(data.evidence) || data.evidence.length > 5 || data.evidence.some(function(link: any) { return typeof link !== 'string' || link.length > 1000 || !/^https:\/\/[^\s]+$/.test(link); }))) throw new Error('Use up to five HTTPS evidence links, at most 1000 characters each');
}
export function operationsJson(value: any): any {
  if (typeof value === 'string') return JSON.parse(value);
  if (value && Array.isArray(value.data)) return JSON.parse(decodeData(new Uint8Array(value.data)));
  if (Array.isArray(value)) return JSON.parse(decodeData(new Uint8Array(value)));
  return value;
}
function sql(nk: nkruntime.Nakama, statement: string, values: any[]): any {
  var rows = nk.sqlQuery(statement, values);
  if (!Array.isArray(rows) || !rows.length) throw new Error('Tournament operations response unavailable');
  return operationsJson(rows[0].result);
}

export function rpcAdminTournamentOperations(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var admin = requireAdmin(ctx, nk, logger);
  var r = request(payload, ['tournamentId']);
  var event = id(r.tournamentId);
  var result = sql(nk, 'SELECT tournament_operations_detail($1::uuid,$2::uuid,true)::text result', [event,user(ctx)]);
  result.worker = sql(nk, 'SELECT tournament_operations_worker_health($1::uuid)::text result', [event]);
  result.contentBudget = sql(nk, 'SELECT tournament_operations_content_budget($1::uuid)::text result', [event]);
  var staffRows = nk.sqlQuery(`SELECT DISTINCT s.role FROM tournament_staff s JOIN admin_users a ON a.id=s.admin_id
    WHERE s.tournament_id=$1::uuid AND a.telegram_id=$2 AND a.is_active`, [event,admin.telegramId]);
  result.roles = admin.adminLevel === 'super_admin' ? ['owner','scheduler','referee','results_manager'] :
    (Array.isArray(staffRows) ? staffRows : []).map(function(row: any) { return row.role; });
  var owner = nk.sqlQuery("SELECT 1 FROM tournaments WHERE id=$1::uuid AND created_by=$2::uuid AND status IN('upcoming','registration')", [event,user(ctx)]);
  if (Array.isArray(owner) && owner.length && result.roles.indexOf('scheduler') < 0) result.roles.push('scheduler');
  return JSON.stringify(result);
}

export function rpcAdminPreviewTournamentOperations(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdmin(ctx, nk, logger);
  var r = request(payload, ['tournamentId','kind','policy','matchId','scope','settings','extendMinutes','opensAt','closesAt']);
  if (r.kind === 'calendar' && !r.tournamentId) {
    return JSON.stringify(sql(nk, 'SELECT tournament_operations_calendar_draft($1::jsonb,$2::jsonb)::text result', [JSON.stringify(r.settings),JSON.stringify(r.policy)]));
  }
  var event = id(r.tournamentId);
  if (r.kind === 'calendar') {
    return JSON.stringify(sql(nk, 'SELECT tournament_operations_calendar($1::uuid,$2::jsonb)::text result', [event,JSON.stringify(r.policy)]));
  }
  if (r.kind === 'recovery') return JSON.stringify(sql(nk, 'SELECT tournament_operations_recovery_plan($1::uuid,$2::integer)::text result',[event,r.extendMinutes]));
  if (r.kind === 'replay') {
    validateOperationsData('replay', { matchId: r.matchId, scope: r.scope, opensAt: r.opensAt, closesAt: r.closesAt }, false, true);
    return JSON.stringify(sql(nk, 'SELECT tournament_replay_impact($1::uuid,$2::uuid,$3,$4::timestamptz,$5::timestamptz)::text result', [event,id(r.matchId),r.scope,r.opensAt,r.closesAt]));
  }
  throw new Error('Choose a calendar, recovery, or replay preview');
}

export function rpcAdminMutateTournamentOperations(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var admin = requireAdmin(ctx, nk, logger);
  var r = request(payload, ['tournamentId','operationId','expectedRevision','action','reason','data']);
  id(r.tournamentId); id(r.operationId);
  if (!Number.isSafeInteger(r.expectedRevision) || r.expectedRevision < 0) throw new Error('Expected tournament revision required');
  if (typeof r.reason !== 'string' || r.reason.trim().length < 5 || r.reason.length > 1000) throw new Error('Provide a reason of 5–1000 characters');
  validateOperationsData(r.action, r.data);
  var fn = r.action === 'replay' ? 'tournament_operations_replay' : r.action === 'adjudicate' ? 'tournament_operations_adjudicate' : 'tournament_operations_mutate';
  var result = sql(nk, 'SELECT ' + fn + '($1::uuid,$2::bigint,$3::boolean,$4::jsonb,$5)::text result',
    [user(ctx),admin.telegramId,admin.adminLevel === 'super_admin',JSON.stringify(r),nk.sha256Hash(JSON.stringify(canonical(r)))]);
  if (Array.isArray(result.runtimeIds)) {
    result.runtimeIds.forEach(function(runtimeId: string) {
      if (!runtimeId || runtimeId.indexOf('__starting__:') === 0) return;
      try { nk.matchSignal(runtimeId, 'cancel_tournament'); }
      catch (error) { logger.info('Superseded tournament runtime already stopped: ' + runtimeId); }
    });
  }
  if (['adjudicate','participant','publish','resolve_case','release_match','release_round','resume_event','recover_outage','replay'].indexOf(r.action) >= 0) {
    runTournamentMaintenanceCycle(nk, logger, r.tournamentId, 8);
  }
  return JSON.stringify(result);
}

export function rpcGetTournamentOperations(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var r = request(payload, ['tournamentId']);
  return JSON.stringify(sql(nk, 'SELECT tournament_operations_detail($1::uuid,$2::uuid,false)::text result', [id(r.tournamentId),user(ctx)]));
}

export function rpcTournamentOperationsAction(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var r = request(payload, ['tournamentId','operationId','action','data']);
  id(r.tournamentId);id(r.operationId);
  validateOperationsData(r.action, r.data, true);
  var result = sql(nk, 'SELECT tournament_operations_player($1::uuid,$2::jsonb,$3)::text result',
    [user(ctx),JSON.stringify(r),nk.sha256Hash(JSON.stringify(canonical(r)))]);
  if (r.action === 'withdraw') {
    (result.runtimeIds || []).forEach(function(runtimeId: string) {
      if (!runtimeId || runtimeId.indexOf('__starting__:') === 0) return;
      try { nk.matchSignal(runtimeId, 'cancel_tournament'); } catch (_) { logger.info('Departed participant runtime already stopped'); }
    });
    runTournamentMaintenanceCycle(nk, logger, r.tournamentId, 8);
  }
  return JSON.stringify(result);
}

export function maintainTournamentOperations(nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  try {
    sql(nk, 'SELECT tournament_operations_maintenance(100)::text result', []);
    nk.sqlQuery('SELECT tournament_operations_settle_departures(100)', []);
    dispatchTournamentOperationsNotices(nk, logger);
    nk.sqlQuery(`SELECT tournament_operations_runtime_lost(m.id,m.nakama_match_id) FROM tournament_matches m
      JOIN tournament_operations o ON o.tournament_id=m.tournament_id AND o.enabled
      JOIN tournaments t ON t.id=m.tournament_id AND t.status='in_progress'
      WHERE m.status='in_progress' AND (m.nakama_match_id IS NULL OR m.nakama_match_id LIKE '__starting__:%')
        AND coalesce(m.started_at,m.last_activity_at,m.created_at)<now()-interval '2 minutes' LIMIT 25`, []);
  }
  catch (error) { logger.error('Tournament operations maintenance will retry: ' + error); throw error; }
}

export function requireLegacyTournamentOperations(nk: nkruntime.Nakama, tournamentId: string): void {
  var rows = nk.sqlQuery('SELECT 1 FROM tournament_operations WHERE tournament_id=$1::uuid AND enabled', [tournamentId]);
  if (Array.isArray(rows) && rows.length) throw new Error('Use tournament operations with a reason and the current revision');
}
