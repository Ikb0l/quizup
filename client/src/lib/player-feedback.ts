import type { TFunction } from 'i18next';
import { classifyFailure, errorText, retrySeconds } from '../../../lib/uiFeedback';

export type PlayerTask = 'load' | 'update' | 'tournament' | 'enter' | 'withdraw' | 'schedule'
  | 'checkin' | 'request' | 'invite' | 'availability' | 'friends' | 'challenge' | 'topics' | 'profile' | 'payment' | 'match';

type FeedbackRule = [RegExp, keyof typeof import('./i18n/locales/en.json').feedback];

const tournamentRules: readonly FeedbackRule[] = [
  [/checkin_required|check.in (?:is )?required/i, 'checkinRequired'],
  [/match unavailable: scheduled|window (?:has not|hasn.t) opened/i, 'scheduled'],
  [/organizer must (?:review|recover)|match unavailable: (?:held|disputed)|event is on hold/i, 'organizer'],
  [/registration (?:is )?(?:closed|ended|not open)|not accepting registrations|entry (?:is )?closed/i, 'entryClosed'],
  [/competition admissions are temporarily paused/i, 'entryPaused'],
  [/cannot withdraw after tournament|withdrawal is closed/i, 'withdrawClosed'],
  [/provide your withdrawal reason/i, 'withdrawReason'],
  [/too low for this tournament|above this tournament range/i, 'ratingRange'],
  [/invitation or public rating eligibility required/i, 'entryRequirements'],
  [/player rating is unavailable/i, 'ratingUnavailable'],
  [/already registered|already entered/i, 'alreadyEntered'],
  [/tournament (?:is )?full|no (?:seats|places) (?:are )?available/i, 'full'],
  [/invitation (?:has expired|expired|is no longer available|not found)/i, 'inviteExpired'],
  [/accepted invitation required|accept your invitation/i, 'acceptFirst'],
  [/check-in (?:has closed|is closed|is not open)/i, 'checkinClosed'],
  [/invalid availability window/i, 'availabilityDates'],
  [/use up to five evidence links|evidence must be HTTPS links/i, 'evidenceLinks'],
  [/published appeal window has closed|results have been published/i, 'appealClosed'],
  [/open case unavailable|case is already closed/i, 'requestClosed'],
  [/choose a case type and describe|add 5[–-]2000 characters/i, 'requestLength'],
  [/too many support requests/i, 'requestLimit'],
  [/too many case updates/i, 'rateLimited'],
  [/match (?:has already |already |has )?(?:been )?(?:ended|completed)|match not found/i, 'matchEnded'],
];

const socialRules: readonly FeedbackRule[] = [
  [/block cleanup pending/i, 'blockCleanupPending'],
  [/user not found|blocked by this user|cannot (?:challenge|(?:send|accept) friend request (?:to|from)) this user/i, 'playerUnavailable'],
  [/already friends/i, 'alreadyFriends'],
  [/request (?:already |is )?pending|already sent a friend request/i, 'requestPending'],
  [/friend request not found|request (?:has )?expired|friend request no longer exists|no pending friend request/i, 'requestExpired'],
  [/cannot (?:challenge|add|block) yourself/i, 'chooseOtherPlayer'],
  [/you already have a pending challenge/i, 'challengePending'],
  [/user already has a pending challenge/i, 'challengeBusy'],
  [/challenge (?:not found|(?:has |is )?(?:expired|no longer pending|declined))/i, 'challengeEnded'],
  [/you (?:are already in a match|cannot challenge while in a match)/i, 'finishMatch'],
  [/(?:already|currently) (?:in a match|playing)|player is busy/i, 'playerBusy'],
  [/not friends|must be friends|can only challenge friends/i, 'friendsOnly'],
];

export function playerErrorText(t: TFunction, error: unknown, task: PlayerTask): string {
  const text = errorText(error);
  const kind = classifyFailure(error);
  if (kind === 'rateLimited') {
    const count = retrySeconds(text);
    return count ? t('feedback.waitSeconds', { count }) : t('feedback.rateLimited');
  }
  if (kind === 'session' || kind === 'permission' || kind === 'tooLarge') return t('feedback.' + kind);
  const rules = ['friends', 'challenge'].includes(task) ? socialRules
    : ['tournament', 'enter', 'withdraw', 'schedule', 'checkin', 'request', 'invite', 'availability', 'match'].includes(task) ? tournamentRules : [];
  const rule = rules.find(([pattern]) => pattern.test(text));
  if (rule) return t('feedback.' + rule[1]);
  if (kind === 'connection' || kind === 'service') {
    // A lost response can still mean that the action succeeded.
    if (['payment', 'request', 'checkin', 'enter', 'withdraw', 'invite', 'challenge', 'availability'].includes(task)) return t('feedback.' + task);
    if (task === 'update') return t('feedback.updateUnconfirmed');
  }
  if (task === 'tournament' && (kind === 'missing' || /tournament not found/i.test(text))) return t('tournaments.errors.notFound');
  return t('feedback.' + (kind || task));
}

export function communityErrorText(t: TFunction, code: string, fallback = 'community.errors.COMMUNITY_FAILED'): string {
  const [key] = code.split(':');
  if (key === 'COMMUNITY_RATE_LIMIT') return playerErrorText(t, code, 'update');
  return t('community.errors.' + key, { defaultValue: t(fallback) });
}
