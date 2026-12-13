import type { SavedChallenge, SavedChallengeFilter } from '../shared/types/savedChallenge';

export const isSavedChallengeTerminal = (challenge: SavedChallenge) =>
  ['completed', 'expired', 'declined', 'cancelled'].includes(challenge.status);
export const canCancelSavedChallenge = (challenge: SavedChallenge, now: number) =>
  challenge.myRole === 'creator' && !isSavedChallengeTerminal(challenge) &&
  challenge.opponentAttempt.status === 'not_started' && (!challenge.expiresAt || Date.parse(challenge.expiresAt) > now);
export const savedChallengeOpponent = (challenge: SavedChallenge) =>
  challenge.myRole === 'creator' ? challenge.recipient : challenge.creator;
export function savedChallengeFilter(challenge: SavedChallenge): SavedChallengeFilter {
  if (isSavedChallengeTerminal(challenge)) return 'completed';
  if (challenge.myAttempt.status === 'in_progress' ||
    (challenge.myAttempt.status === 'not_started' && (challenge.myRole === 'creator' || challenge.status === 'pending'))) return 'your_turn';
  return 'waiting';
}
export function savedChallengeStatusKey(challenge: SavedChallenge) {
  if (isSavedChallengeTerminal(challenge)) return challenge.status;
  if (challenge.myAttempt.status === 'in_progress') return 'inProgress';
  if (challenge.myAttempt.status === 'completed') return challenge.opponentAttempt.status === 'in_progress' ? 'friendPlaying' : 'waitingFriend';
  return challenge.myRole === 'creator' ? 'draft' : 'yourTurn';
}
export function savedChallengePath(id?: string) { return '#/challenges' + (id ? '/' + encodeURIComponent(id) : ''); }
export function openSavedChallenge(id?: string, parentTab = 'play') {
  const hash = savedChallengePath(id);
  if (window.location.hash === hash) return;
  const fromDetail = /^#\/challenges\/[^/?]+/.test(window.location.hash);
  const state = window.history.state;
  if (!id && fromDetail) {
    // Returning to a hub must not put the detail behind it again.
    if (state?.challengeOrigin === '#/challenges' && state?.discoveryNavigation) {
      window.history.back();
      return;
    }
    window.history.replaceState(state, '', hash);
  } else {
    window.history.pushState({ discoveryNavigation: true, parentTab,
      challengeOrigin: window.location.hash || '#/home' }, '', hash);
  }
  window.dispatchEvent(new Event('hashchange'));
}
export function savedChallengeStartParam(value: string) {
  const id = value.startsWith('sc_') ? value.slice(3) : value.startsWith('saved_challenge:') ? value.slice(16)
    : value.startsWith('challenge:') ? value.slice(10) : '';
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id) ? id : null;
}
