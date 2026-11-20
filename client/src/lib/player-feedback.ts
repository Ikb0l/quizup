import type { TFunction } from 'i18next';
import { classifyFailure, errorText, retrySeconds } from '../../../lib/uiFeedback';

export type PlayerTask = 'load' | 'update' | 'tournament' | 'enter' | 'withdraw' | 'schedule'
  | 'checkin' | 'request' | 'invite' | 'friends' | 'challenge' | 'topics' | 'profile' | 'payment' | 'match';

const tournamentRules: ReadonlyArray<[RegExp, string]> = [
  [/checkin_required|check.in (?:is )?required/i, 'checkinRequired'],
  [/match unavailable: scheduled|window (?:has not|hasn.t) opened/i, 'scheduled'],
  [/organizer must (?:review|recover)|match unavailable: (?:held|disputed)|event is on hold/i, 'organizer'],
  [/registration (?:is )?(?:closed|ended)|entry (?:is )?closed/i, 'entryClosed'],
  [/already registered|already entered/i, 'alreadyEntered'],
  [/tournament (?:is )?full|no seats (?:are )?available/i, 'full'],
  [/invitation (?:has )?expired/i, 'inviteExpired'],
  [/match (?:has already |already |has )?(?:ended|completed)|match not found/i, 'matchEnded'],
];

const socialRules: ReadonlyArray<[RegExp, string]> = [
  [/user not found|blocked by this user/i, 'playerUnavailable'],
  [/already friends/i, 'alreadyFriends'],
  [/request (?:already |is )?pending|already sent a friend request/i, 'requestPending'],
  [/friend request not found|request (?:has )?expired|friend request no longer exists/i, 'requestExpired'],
  [/cannot (?:challenge|add|block) yourself/i, 'chooseOtherPlayer'],
  [/already (?:in a match|playing)|player is busy/i, 'playerBusy'],
  [/not friends|must be friends/i, 'friendsOnly'],
];

export function playerErrorText(t: TFunction, error: unknown, task: PlayerTask): string {
  const text = errorText(error);
  const kind = classifyFailure(error);
  if (kind === 'rateLimited') {
    const count = retrySeconds(text);
    return count ? t('feedback.waitSeconds', { count }) : t('feedback.rateLimited');
  }
  if (kind === 'connection' || kind === 'service') {
    if (task === 'payment' || task === 'request' || task === 'checkin') return t('feedback.' + task);
    if (['enter', 'withdraw', 'invite', 'challenge'].includes(task)) return t('feedback.' + task);
    if (task === 'update') return t('feedback.updateUnconfirmed');
    return t('feedback.' + kind);
  }
  if (kind && kind !== 'missing') return t('feedback.' + kind);
  const rules = ['friends', 'challenge'].includes(task) ? socialRules
    : ['tournament','enter','withdraw','schedule','checkin','request','invite','match'].includes(task) ? tournamentRules : [];
  const rule = rules.find(([pattern]) => pattern.test(text));
  return t('feedback.' + (rule ? rule[1] : kind || task));
}
