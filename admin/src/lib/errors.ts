import { classifyFailure, errorText, isDiagnosticText, retrySeconds } from '../../../lib/uiFeedback';

// Only use this class for copy authored by the admin app, never for a server response.
export class OperatorFeedback extends Error {}

const explanations: ReadonlyArray<[RegExp, string]> = [
  [/DUPLICATE_QUESTION/, 'This question is already active in the topic. Edit it or choose another question.'],
  [/invalid category\b|valid category required|select an active topic|topic is no longer available/i, 'Choose an active topic from the list.'],
  [/invalid difficulty/i, 'Choose Easy, Medium or Hard.'],
  [/invalid question type/i, 'Choose a question type.'],
  [/options must be an array of 2 to 6 items/i, 'Add 2–6 answer choices.'],
  [/all options must be non-empty strings/i, 'Fill in each answer or remove the empty choices.'],
  [/invalid correct index|invalid options for correct index/i, 'Select the correct answer from the choices.'],
  [/question not found|no matching questions found/i, 'The selection is unavailable. Refresh the question list.'],
  [/export expired or unavailable/i, 'This export is unavailable. Start a new export.'],
  [/select up to 100 questions per export/i, 'Select up to 100 questions per export.'],
  [/TOURNAMENT_BANK_RESERVED/, 'This bank is reserved. Review the linked competition before changing its visibility.'],
  [/SEASON_PUBLISHED_TOPIC_DEPENDENCY/, 'A published season uses this topic. Review its dependencies before editing.'],
  [/CHAMPIONSHIP_CONTENT_UNAVAILABLE/, 'The final needs more eligible private questions. Add replacements or review its selected pool.'],
  [/SCHEDULED_BANK_UNREADY/, 'This edit would leave a scheduled event short of questions. Replace its bank or add eligible questions first.'],
  [/BACKUP_TOPIC_CONFLICT/, 'The destination topic settings differ from the backup. Review its parent, visibility and rating policy before restoring.'],
  [/BACKUP_INCOMPLETE/, 'Every row in a full backup must validate. Check the error report before restoring.'],
  [/BACKUP_QUESTION_CONFLICT/, 'A destination question has changed since this backup. Review the differences before restoring.'],
  [/BACKUP_REVIEW_REQUIRED/, 'Review the visibility and rating settings for legacy topics before restoring.'],
  [/ordinary_tournament_scope/, 'Casual tournaments use a public topic, open entry, unrated games and no placement rewards.'],
  [/SEASON_PREVIEW_EXPIRED/, 'Review expired. Choose Refresh review before scheduling.'],
  [/SEASON_REVIEW_CHANGED/, 'The season or question bank changed after review. Choose Refresh review.'],
  [/SEASON_PUBLICATION_BLOCKED/, 'Scheduling is blocked. Choose Refresh review to see the exact blockers.'],
  [/SEASON_REVISION_CONFLICT|CHAMPIONSHIP_REVISION_CONFLICT/, 'The season changed. Refresh season, then choose Load latest setup.'],
  [/SEASON_EXISTING_FINAL_REQUIRES_ADVANCED/, 'A final already exists. Manage it in the Final workspace.'],
  [/SEASON_EXPIRED_ADMISSION_WITHOUT_EVIDENCE/, 'This match expired without a result. Wait for the result or choose Exclude source from season credit.'],
  [/SEASON_FINAL_SCHEDULE_CONFLICT/, 'Choose an earlier season end so invitations can close after settlement and players have time to reply.'],
  [/SEASON_SERIES_SCHEDULE_CONFLICT/, 'Choose an earlier end so settlement finishes before the next monthly season starts.'],
  [/SEASON_INVALID_DURATION/, 'A season must last 7–90 days. Adjust its dates.'],
  [/CHAMPIONSHIP_INVALID_DATES/, 'Close invitations before the final starts. Check the end date.'],
  [/championship end must cover every scheduled round/i, 'The final ends before all scheduled rounds finish. Extend its end time or leave it empty to follow the tournament schedule.'],
  [/playing hours cannot|start inside its daily playing hours/i, 'Extend daily playing hours to fit a round and its start time.'],
  [/invalid tournament operations policy/i, 'Check the tournament schedule settings and review again.'],
  [/tournament is being updated/i, 'Another change is in progress. Wait a moment, then refresh the tournament.'],
  [/need at least 2 (?:admitted )?participants to start tournament/i, 'Admit at least two players before starting the tournament.'],
  [/remove ineligible entrants before starting/i, 'Review the roster and remove ineligible players before starting.'],
  [/qualification check-in must finalize before starting/i, 'Finish qualification check-in before starting the tournament.'],
  [/resolve open cases and wait for appeals/i, 'Resolve open cases and wait for the appeal period to end before publishing.'],
  [/only the assigned referee/i, 'Ask the assigned referee to resolve this case.'],
  [/case is already closed/i, 'This case is closed. Refresh to see the decision.'],
  [/invitation rules are fixed after invitations are sent/i, 'Invitations have been sent. Create a new event to change the entry rules.'],
  [/invitation changed|tournament entrants changed/i, 'The roster changed. Refresh it before continuing.'],
  [/tournament rules are fixed after it starts/i, 'This tournament has started. Its rules are locked.'],
  [/invalid or duplicate tournament seed|seed \d+ is already assigned/i, 'Choose an unused seed within the bracket.'],
  [/tournament changed/i, 'Tournament changed. Refresh and review your decision.'],
  [/maintenance could not reach the database/i, 'Automation couldn’t reach the database. Check its connection before retrying.'],
  [/reviewed replay|resolved match requires/i, 'This match is complete. Use the replay review to change it.'],
  [/choose a future window long enough/i, 'Choose a future window long enough for the full round.'],
  [/reschedule dependent|reschedule later rounds first/i, 'Adjust the dependent rounds first, then reschedule this match.'],
  [/recover the running attempt/i, 'Recover the running game before changing its schedule.'],
  [/removal.*(?:being updated|busy)|accounting is busy/i, 'Results are being updated. Wait, then review removal again.'],
  [/removal preview expired|competition changed.*review|removal request changed/i, 'The removal review is out of date. Review the impact again.'],
  [/type the exact competition name/i, 'Enter the competition name exactly as shown.'],
  [/removal blocked/i, 'Removal is blocked. Review the outstanding items before continuing.'],
  [/competition already removed/i, 'This competition was removed. Refresh the list.'],
  [/GAME_SETTINGS_CONFLICT|AI_SCHEDULE_CONFLICT|STALE_REVISION/i, 'Another admin saved changes. Refresh before saving yours.'],
  [/default questions for normal categories cannot exceed/i, 'Keep the default question count within the normal topic limit.'],
  [/default questions for vocabulary categories cannot exceed/i, 'Keep the default question count within the vocabulary limit.'],
  [/game settings (?:revision|commit receipt) unavailable|invalid game settings revision/i, 'Couldn’t verify the saved game settings. Reload them before saving again.'],
  [/COMMUNITY_PIN_LIMIT/, 'Three posts are already pinned. Unpin one first.'],
  [/COMMUNITY_INVALID/, 'Check the values and expiry date.'],
  [/COMMUNITY_STALE|COMMUNITY_REQUEST_CONFLICT/, 'This record changed. Reload it before editing.'],
  [/COMMUNITY_UNAVAILABLE/, 'This content is unavailable to your account.'],
  [/invalid (?:admin |login )?token|admin token.*invalid|invalid admin credentials/i, 'Check your Telegram ID and admin token.'],
  [/telegram.*(?:expired|too old)|(?:expired|invalid) initdata/i, 'Reopen the admin app in Telegram to sign in again.'],
  [/admin access has been revoked/i, 'Your admin access was removed. Contact a super admin.'],
  [/admin access could not be verified/i, 'Couldn’t verify your admin access. Try again shortly.'],
  [/super admin access required/i, 'Ask a super admin to perform this action.'],
  [/rpc function not found/i, 'This feature is unavailable on this server.'],
  [/this topic has no stored rating/i, 'Initialize this topic’s rating before adjusting it.'],
  [/ranked reset maintenance is in progress/i, 'Wait for the ranked reset to finish before adjusting ratings.'],
  [/ADMIN_TOPIC_MMR_BUSY.*active (?:match|search)/i, 'Wait for the player to finish their game or search before adjusting the rating.'],
  [/ADMIN_TOPIC_MMR_BUSY|current rating is unavailable/i, 'Couldn’t verify the player’s status. Refresh the player and try again.'],
  [/a ranked reset job is already running/i, 'A ranked reset is already running. Check its progress before starting another.'],
  [/cannot start reset while matches are active/i, 'Wait for active matches to finish before starting the reset.'],
  [/account eligibility changed/i, 'Account eligibility changed. Review the selection again.'],
  [/conduct changed|ranked[_ ](?:conduct|restriction).*stale|restriction (?:changed|expired)/i, 'Conduct changed. Refresh the player’s restrictions before taking action.'],
  [/duplicate key|already exists/i, 'A matching record already exists. Check the list before adding another.'],
  [/invalid.*(?:image|photo).*format|unsupported (?:image|file) (?:type|format)/i, 'Choose an image in a supported format.'],
];

export function getErrorMessage(error: unknown, fallback = 'Couldn’t complete this request. Refresh to check its status.'): string {
  if (error instanceof OperatorFeedback) return error.message;
  const text = errorText(error);
  const kind = classifyFailure(error);
  if (kind === 'rateLimited') {
    const seconds = retrySeconds(text);
    return seconds ? `Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.` : 'Too many attempts. Wait a moment before trying again.';
  }
  const minutes = /round window too short; allow at least (\d{1,5}) minutes/i.exec(text);
  if (minutes) return `Set Round window to at least ${minutes[1]} minutes, then review again.`;
  const limit = /questionCount exceeds allowed max for selected category \(([1-9]\d{0,3})\)/i.exec(text);
  if (limit) return `Choose at most ${limit[1]} questions for this topic.`;
  const match = explanations.find(([pattern]) => pattern.test(text));
  if (match) return match[1];
  switch (kind) {
    case 'session': return 'Your session expired. Sign in again.';
    case 'permission': return 'Your admin role does not allow this action.';
    case 'changed': return 'This record changed. Refresh before editing.';
    case 'missing': return 'This record is unavailable. Refresh the list.';
    case 'tooLarge': return 'Choose a smaller file.';
    case 'service': return 'The service is temporarily unavailable. Try again shortly.';
    case 'connection': return 'Connection interrupted. Refresh to check the current status.';
    default: return fallback;
  }
}

// For fields explicitly documented as display copy, such as question import row issues.
export function operatorReason(text: string, fallback: string): string {
  return text.trim() && !isDiagnosticText(text) ? text : getErrorMessage(text, fallback);
}

export async function adminSignInMessage(error: unknown, method: 'telegram' | 'token'): Promise<string> {
  let failure = error;
  if (typeof Response !== 'undefined' && error instanceof Response) {
    let body: unknown;
    try { body = await error.clone().json(); } catch { /* Empty and non-JSON responses still have a status. */ }
    const retry = error.headers.get('Retry-After');
    const delay = retry && /^\d{1,5}$/.test(retry) ? ` Try again in ${retry} seconds.` : '';
    failure = { message: errorText(body) + delay, status: error.status };
  }
  const kind = classifyFailure(failure);
  const text = errorText(failure);
  if (kind === 'rateLimited') return getErrorMessage(failure);
  if (kind === 'permission') return 'This account needs admin access. Contact a super admin.';
  if (method === 'telegram' && (kind === 'session' || /initdata|telegram.*expired/i.test(text))) {
    return 'Reopen the admin app in Telegram to sign in again.';
  }
  if (method === 'token' && (kind === 'session' || /invalid.*(?:token|credentials)/i.test(text))) {
    return 'Check your Telegram ID and admin token.';
  }
  if (kind === 'connection') return 'Connection interrupted. Check your connection and sign in again.';
  return getErrorMessage(failure, 'Couldn’t sign in. Try again shortly.');
}
