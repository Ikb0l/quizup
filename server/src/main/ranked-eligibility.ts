/** Admission only: do not recheck accounts while an ordinary game is playing.
 * The SQL source is authoritative; native ticket properties and storage hints
 * cannot grant ranked eligibility. There is deliberately no cached result. */
export type RankedEligibilityReason = 'ranked_account_ineligible' | 'ranked_eligibility_unavailable';

export interface RankedEligibilityResult {
  eligible: boolean;
  reason: RankedEligibilityReason | null;
  retryable: boolean;
  message: string;
  /** Internal only. Never publish a participant's eligibility to their opponent. */
  ineligibleUserIds: string[];
}

export interface RankedEligibilityError {
  code: 7 | 14;
  message: string;
  reason: RankedEligibilityReason;
  retryable: boolean;
}

const ACCOUNT_MESSAGE = 'Ranked play is currently unavailable.';
const SOURCE_MESSAGE = 'Ranked eligibility is temporarily unavailable. Please try again shortly.';
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function ineligible(ids: string[]): RankedEligibilityResult {
  return { eligible: false, reason: 'ranked_account_ineligible', retryable: false,
    message: ACCOUNT_MESSAGE, ineligibleUserIds: ids };
}

function unavailable(logger: nkruntime.Logger): RankedEligibilityResult {
  // Do not echo SQL errors: their details are not player-facing evidence.
  logger.warn('Ranked eligibility source unavailable; admission refused');
  return { eligible: false, reason: 'ranked_eligibility_unavailable', retryable: true,
    message: SOURCE_MESSAGE, ineligibleUserIds: [] };
}

function pgBoolean(value: any): boolean | null {
  if (value === true || value === 't' || value === 'true') return true;
  if (value === false || value === 'f' || value === 'false') return false;
  return null;
}

/** Read a single account or the complete matched pair in one SQL statement.
 * Missing accounts are explicit false rows. An incomplete/malformed response
 * is an unavailable source, never permission to start a game or a ban finding. */
export function checkRankedEligibility(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  userIds: string[]): RankedEligibilityResult {
  if (!Array.isArray(userIds) || userIds.length < 1 || userIds.length > 2
    || userIds.some(function(id) { return typeof id !== 'string' || !ACCOUNT_ID.test(id); })) {
    return ineligible([]);
  }
  var ids = userIds.map(function(id) { return id.toLowerCase(); }).filter(function(id, index, all) {
    return all.indexOf(id) === index;
  });
  try {
    var result: any = nk.sqlQuery('SELECT user_id, eligible FROM ranked_account_eligibility($1::uuid[])', [ids]);
    var rows: any[] | null = Array.isArray(result) ? result
      : result && Array.isArray(result.rows) ? result.rows : null;
    if (!rows || rows.length !== ids.length) return unavailable(logger);
    var seen: { [id: string]: boolean } = {};
    var blocked: { [id: string]: boolean } = {};
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var id = row && typeof row.user_id === 'string' ? row.user_id.toLowerCase() : '';
      var eligible = row ? pgBoolean(row.eligible) : null;
      if (ids.indexOf(id) < 0 || seen[id] || eligible === null) return unavailable(logger);
      seen[id] = true;
      if (!eligible) blocked[id] = true;
    }
    var ineligibleIds = ids.filter(function(id) { return blocked[id]; });
    if (ineligibleIds.length) return ineligible(ineligibleIds);
    return { eligible: true, reason: null, retryable: false, message: '', ineligibleUserIds: [] };
  } catch (_) {
    return unavailable(logger);
  }
}

/** Runtime-compatible safe errors. Code 14 is retryable source unavailability;
 * code 7 is denied admission. Neither includes private metadata or ban notes. */
export function assertRankedEligibility(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  userIds: string[]): void {
  var result = checkRankedEligibility(nk, logger, userIds);
  if (result.eligible) return;
  var reason = result.reason as RankedEligibilityReason;
  var error: RankedEligibilityError = { code: result.retryable ? 14 : 7,
    message: (result.retryable ? 'RANKED_ELIGIBILITY_UNAVAILABLE: ' : 'RANKED_ACCOUNT_INELIGIBLE: ') + result.message,
    reason: reason, retryable: result.retryable };
  throw error;
}
