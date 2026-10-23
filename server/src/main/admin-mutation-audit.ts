import { decodeData } from './utils';

// Wrap only an already-authorized RPC's Nakama handle. Each database mutation
// receives its own atomic receipt and exact before/after row audit. Other runtime
// services keep their normal methods and connection behavior.
export function withAdminMutationAudit(
  nk: nkruntime.Nakama,
  actorId: string,
  telegramId: number,
  action: string,
  request: { operationId?: string; reason?: string }
): nkruntime.Nakama {
  var operationId = request.operationId || nk.uuidv4();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(operationId)) {
    throw new Error('Invalid operationId');
  }
  var wrapped = Object.create(nk) as nkruntime.Nakama;
  var statementCounts: { [sql: string]: number } = {};
  var stepIdentities: { [step: number]: string } = {};
  var legacyStepOwners: { [step: number]: string } = {};
  var generatedId = 0;
  // Stable IDs keep multi-row create/import parameters identical on an operation retry.
  wrapped.uuidv4 = function(): string {
    generatedId++;
    var suffix = ((parseInt(operationId.slice(-8), 16) ^ generatedId) >>> 0).toString(16);
    return operationId.slice(0, -8) + ('00000000' + suffix).slice(-8);
  };
  var run = function(sql: string, parameters: any[] | undefined, returnsRows: boolean): any {
    var occurrence = statementCounts[sql] || 0;
    statementCounts[sql] = occurrence + 1;
    // A retry can skip completed earlier lifecycle steps. Identify this SQL
    // template independently of unrelated statements that happened before it.
    var identity = sql + ':' + occurrence, step = 0;
    for (var i = 0; i < identity.length; i++) step = ((step * 31) + identity.charCodeAt(i)) | 0;
    // Keep the old step for the first identity at each legacy hash so an
    // in-flight operation can reuse its pre-upgrade receipt. Repeated SQL
    // occurrences sometimes shared that step because >>> 1 dropped the low
    // bit. Give only those later occurrences a separate stable hash.
    var legacyStep = step >>> 1;
    var legacyOwner = legacyStepOwners[legacyStep];
    if (legacyOwner && legacyOwner !== sql) {
      // Resolving this across SQL templates would depend on call order. Fail
      // explicitly rather than risk replaying a pre-upgrade mutation.
      throw new Error('Admin mutation step hash collision across SQL templates');
    }
    if (legacyOwner) {
      var alternateIdentity = identity + ':receipt-v2';
      step = 0;
      for (var alt = 0; alt < alternateIdentity.length; alt++) {
        step = ((step * 31) + alternateIdentity.charCodeAt(alt)) | 0;
      }
      step = step & 0x7fffffff;
      if (step === legacyStep) throw new Error('Admin mutation alternate step hash collision');
    } else {
      legacyStepOwners[legacyStep] = sql;
      step = legacyStep;
    }
    if (stepIdentities[step] && stepIdentities[step] !== identity) {
      throw new Error('Admin mutation step hash collision');
    }
    stepIdentities[step] = identity;
    var result = nk.sqlQuery('SELECT execute_admin_mutation($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)::text AS result', [
      actorId, telegramId, operationId, step, action, sql, JSON.stringify(parameters || []), returnsRows, request.reason || null,
    ]);
    var rows = Array.isArray(result) ? result : [];
    if (!rows.length || !rows[0].result) throw new Error('Admin mutation receipt unavailable');
    var receipt: any = rows[0].result;
    var bytes: any = Array.isArray(receipt) ? receipt : receipt && receipt.data;
    if (!bytes && receipt && typeof receipt === 'object' && !receipt.rows) {
      var keys = Object.keys(receipt);
      if (keys.length && keys.every(function(key) { return /^\d+$/.test(key); })) {
        bytes = keys.sort(function(a, b) { return Number(a) - Number(b); }).map(function(key) { return receipt[key]; });
      }
    }
    if (Array.isArray(bytes)) receipt = JSON.parse(decodeData(new Uint8Array(bytes)));
    else if (typeof receipt === 'string') receipt = JSON.parse(receipt);
    if (!receipt || !Array.isArray(receipt.rows) || !Number.isFinite(Number(receipt.rowsAffected))) {
      throw new Error('Invalid admin mutation receipt');
    }
    return returnsRows ? receipt.rows : { rowsAffected: receipt.rowsAffected };
  };
  var isMutation = function(sql: string): boolean {
    return /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(questions|categories|rank_tiers|game_config|tournaments|tournament_participants|tournament_matches|tournament_waitlist|tournament_qualification_snapshots|tournament_qualifiers|tournament_qualification_outbox|user_bans)\b/i.test(sql)
      || /^\s*SELECT\b[\s\S]*\b(admin_tournament_invite|admin_tournament_revoke|cancel_tournament|season_online_disqualify_before_start|initialize_tournament_bracket|resume_tournament|delete_unplayed_tournament|assign_tournament_seed|shuffle_tournament_seeds|publish_question_draft|commit_question_import|activate_question_import|set_question_publication|delete_topic_questions|apply_game_settings_revision|snapshot_tournament_qualification|finalize_tournament_qualification|replay_tournament_tiebreak|deliver_tournament_qualification_notifications)\s*\(/i.test(sql);
  };
  wrapped.sqlQuery = function(sql: string, parameters?: any[]): nkruntime.SqlQueryResult {
    return isMutation(sql) ? run(sql, parameters, true) : nk.sqlQuery(sql, parameters);
  };
  wrapped.sqlExec = function(sql: string, parameters?: any[]): nkruntime.SqlExecResult {
    // Row triggers replace these old best-effort summary writes in this scope.
    if (/^\s*INSERT\s+INTO\s+admin_audit_log\b/i.test(sql)) return { rowsAffected: 0 };
    return isMutation(sql) ? run(sql, parameters, false) : nk.sqlExec(sql, parameters);
  };
  return wrapped;
}
