import { create } from 'zustand';
import nakama, { type ChallengeNotification } from '../shared/lib/nakama';
import type { SavedChallenge, SavedChallengeCounts, SavedChallengeOperation, SavedChallengePage, SavedChallengeResponse } from '../shared/types/savedChallenge';

interface PendingAnswer { challengeId: string; questionNumber: number; answerIndex: number }
interface PendingCreate { friendId: string; categoryId: string; requestId: string }
interface SavedChallengeState {
  playingId: string | null;
  ownerId: string | null; challenges: SavedChallenge[]; details: Record<string, SavedChallenge>;
  loaded: boolean; loading: boolean; loadingMore: boolean; detailLoading: string | null;
  nextCursor: string | null; listError: string | null; error: string | null; errorRetryable: boolean;
  counts: SavedChallengeCounts | null;
  liveInvites: ChallengeNotification[];
  discardLiveInvites: (blocked: Set<string>) => void;
  busy: string | null; clockOffsetMs: number;
  pendingAnswers: Record<string, PendingAnswer>;
  setOwner: (ownerId: string | null) => void;
  fetchList: (options?: { append?: boolean; background?: boolean }) => Promise<void>;
  fetchDetail: (id: string, background?: boolean) => Promise<SavedChallenge | null>;
  createChallenge: (friendId: string, categoryId: string) => Promise<SavedChallenge | null>;
  act: (operation: SavedChallengeOperation, id: string, payload?: Record<string, unknown>) => Promise<SavedChallenge | null>;
  answer: (id: string, questionNumber: number, answerIndex: number) => Promise<SavedChallenge | null>;
  retryAnswer: (id: string) => Promise<SavedChallenge | null>;
}
const initial = {
  playingId: null,
  ownerId: null, challenges: [], liveInvites: [], details: {}, loaded: false, loading: false, loadingMore: false,
  detailLoading: null, nextCursor: null, listError: null, error: null, errorRetryable: true, counts: null,
  busy: null, clockOffsetMs: 0, pendingAnswers: {},
};
function readPending<T>(owner: string, kind: string): T | null {
  try { return JSON.parse(localStorage.getItem('saved-challenges:' + owner + ':' + kind) || 'null') as T | null; } catch { return null; }
}
function writePending(owner: string, kind: string, value: unknown) {
  try { const key = 'saved-challenges:' + owner + ':' + kind; if (value) localStorage.setItem(key, JSON.stringify(value)); else localStorage.removeItem(key); } catch { /* Server state remains authoritative when browser storage is unavailable. */ }
}
function countKey(challenge: SavedChallenge): keyof SavedChallengeCounts {
  return ['completed', 'expired', 'declined', 'cancelled'].includes(challenge.status) ? 'completed'
    : ['not_started', 'in_progress'].includes(challenge.myAttempt.status) ? 'yourTurn' : 'waiting';
}
function answerResolved(challenge: SavedChallenge, pending: PendingAnswer) {
  return ['completed', 'expired', 'declined', 'cancelled'].includes(challenge.status)
    || challenge.myAttempt.status !== 'in_progress' || challenge.myAttempt.phase === 'reveal'
    || challenge.myAttempt.questionNumber !== pending.questionNumber;
}
function persistAnswers(owner: string, answers: Record<string, PendingAnswer>) {
  writePending(owner, 'answer', Object.keys(answers).length ? answers : null);
}
export const useSavedChallengeStore = create<SavedChallengeState>((set, get) => {
  let epoch = 0;
  let listVersion = 0;
  let liveInviteVersion = 0;
  let detailVersion = 0;
  let mutationVersion = 0;
  let pendingCreate: PendingCreate | null = null;
  const apply = (challenge: SavedChallenge, serverTimeMs: number, startedAt: number) => {
    const current = get();
    mutationVersion++;
    const details = { ...current.details, [challenge.id]: challenge };
    const challenges = current.challenges.some(row => row.id === challenge.id)
      ? current.challenges.map(row => row.id === challenge.id ? challenge : row) : [challenge, ...current.challenges];
    const pending = current.pendingAnswers[challenge.id];
    const pendingAnswers = { ...current.pendingAnswers };
    if (pending && answerResolved(challenge, pending)) {
      delete pendingAnswers[challenge.id];
      if (current.ownerId) persistAnswers(current.ownerId, pendingAnswers);
    }
    const previous = current.challenges.find(row => row.id === challenge.id);
    const counts = current.counts && previous ? { ...current.counts } : current.counts;
    if (counts && previous && countKey(previous) !== countKey(challenge)) {
      counts[countKey(previous)] = Math.max(0, counts[countKey(previous)] - 1);
      counts[countKey(challenge)]++;
    }
    set({ details, challenges,
      counts,
      clockOffsetMs: Number.isFinite(serverTimeMs) ? serverTimeMs - (startedAt + Date.now()) / 2 : current.clockOffsetMs,
      pendingAnswers,
    });
  };
  const actionError = (response: SavedChallengeResponse) => {
    if (!response.success) set({ error: response.error?.code || 'unavailable', errorRetryable: response.error?.retryable === true });
    else set({ error: null });
  };
  return {
    ...initial,
    setOwner: ownerId => {
      if (get().ownerId === ownerId) return;
      epoch++; listVersion++; detailVersion++; mutationVersion++;
      pendingCreate = ownerId ? readPending<PendingCreate>(ownerId, 'create') : null;
      const saved = ownerId ? readPending<PendingAnswer | Record<string, PendingAnswer>>(ownerId, 'answer') : null;
      const valid = (answer: unknown): answer is PendingAnswer => !!answer && typeof answer === 'object'
        && typeof (answer as PendingAnswer).challengeId === 'string'
        && Number.isInteger((answer as PendingAnswer).questionNumber) && Number.isInteger((answer as PendingAnswer).answerIndex);
      // Read the old single-answer format too; upgrading never loses a first choice.
      const answers = valid(saved) ? [saved] : saved && typeof saved === 'object' ? Object.values(saved).filter(valid) : [];
      const pendingAnswers = Object.fromEntries(answers.map(answer => [answer.challengeId, answer]));
      set({ ...initial, ownerId, pendingAnswers });
    },
    discardLiveInvites: blocked => {
      ++liveInviteVersion;
      set(state => ({ liveInvites: state.liveInvites.filter(invite => !blocked.has(invite.fromUserId)) }));
    },
    fetchList: async (options = {}) => {
      if (!get().ownerId || get().loading || get().loadingMore || (options.append && !get().nextCursor)) return;
      const currentEpoch = epoch, version = ++listVersion, startedAt = Date.now(), currentMutation = mutationVersion;
      const inviteVersion = liveInviteVersion;
      const cursor = options.append ? get().nextCursor : null;
      set({ loading: !options.append, loadingMore: !!options.append, ...(options.background ? {} : { listError: null }) });
      try {
        const response = await nakama.rpc<SavedChallengePage>('saved_challenges', { operation: 'list', limit: 30, includeLive: true, ...(cursor ? { cursor } : {}) });
        if (epoch !== currentEpoch || version !== listVersion) return;
        if (!response.success) { set({ listError: response.error?.code || 'unavailable' }); return; }
        // Mutations can finish while a head refresh is in flight. Keep their newer detail snapshots.
        const unique = new Map([...(response.openChallenges || []), ...(response.challenges || [])].map(row => [row.id, row]));
        const rows = [...unique.values()].map(row => mutationVersion !== currentMutation && get().details[row.id] ? get().details[row.id] : row);
        const ids = new Set(rows.map(row => row.id));
        const challenges = options.append ? [...get().challenges.filter(row => !ids.has(row.id)), ...rows] : rows;
        if (mutationVersion !== currentMutation) for (const row of get().challenges) if (!ids.has(row.id) && get().details[row.id]) challenges.unshift(row);
        // List entries deliberately omit private attempt questions and review. Do not replace full details with summaries.
        const pendingAnswers = { ...get().pendingAnswers };
        for (const row of rows) {
          const pending = pendingAnswers[row.id];
          if (pending && answerResolved(row, pending)) delete pendingAnswers[row.id];
        }
        if (get().ownerId) persistAnswers(get().ownerId!, pendingAnswers);
        set({ challenges, ...(inviteVersion === liveInviteVersion ? { liveInvites: response.liveInvites || [] } : {}),
          loaded: true, listError: null, nextCursor: response.nextCursor || null,
          pendingAnswers,
          counts: mutationVersion !== currentMutation ? get().counts : response.counts || null,
          clockOffsetMs: Number.isFinite(response.serverTimeMs) ? response.serverTimeMs - (startedAt + Date.now()) / 2 : get().clockOffsetMs });
      } catch { if (epoch === currentEpoch && version === listVersion) set({ listError: 'network' }); }
      finally { if (epoch === currentEpoch && version === listVersion) set({ loading: false, loadingMore: false }); }
    },
    fetchDetail: async (id, background = false) => {
      if (!get().ownerId || get().busy || get().detailLoading) return get().details[id] || null;
      const currentEpoch = epoch, version = ++detailVersion, currentMutation = mutationVersion, startedAt = Date.now();
      set({ detailLoading: id, ...(background ? {} : { error: null }) });
      try {
        const response = await nakama.rpc<SavedChallengeResponse>('saved_challenges', { operation: 'get', challengeId: id });
        if (epoch !== currentEpoch || version !== detailVersion || currentMutation !== mutationVersion) return null;
        if (response.challenge) apply(response.challenge, response.serverTimeMs, startedAt);
        actionError(response);
        return response.success ? response.challenge || null : null;
      } catch { if (epoch === currentEpoch && version === detailVersion) set({ error: 'network', errorRetryable: true }); return null; }
      finally { if (epoch === currentEpoch && version === detailVersion) set({ detailLoading: null }); }
    },
    createChallenge: async (friendId, categoryId) => {
      const owner = get().ownerId;
      if (!owner || get().busy) return null;
      if (!pendingCreate || pendingCreate.friendId !== friendId || pendingCreate.categoryId !== categoryId) {
        pendingCreate = { friendId, categoryId, requestId: crypto.randomUUID() };
        writePending(owner, 'create', pendingCreate);
      }
      const currentEpoch = epoch, startedAt = Date.now(); mutationVersion++; detailVersion++;
      set({ busy: 'create', detailLoading: null, error: null });
      try {
        const response = await nakama.rpc<SavedChallengeResponse>('saved_challenges', { operation: 'create', ...pendingCreate });
        if (epoch !== currentEpoch) return null;
        if (response.challenge) apply(response.challenge, response.serverTimeMs, startedAt);
        actionError(response);
        if (response.success || response.error?.retryable === false) { pendingCreate = null; writePending(owner, 'create', null); }
        return response.success ? response.challenge || null : null;
      } catch { if (epoch === currentEpoch) set({ error: 'network', errorRetryable: true }); return null; }
      finally { if (epoch === currentEpoch) set({ busy: null }); }
    },
    act: async (operation, id, payload = {}) => {
      if (!get().ownerId || get().busy) return null;
      const currentEpoch = epoch, startedAt = Date.now(); mutationVersion++; detailVersion++;
      set({ busy: operation, detailLoading: null, error: null });
      try {
        const response = await nakama.rpc<SavedChallengeResponse>('saved_challenges', { operation, challengeId: id, ...payload });
        if (epoch !== currentEpoch) return null;
        if (response.challenge) apply(response.challenge, response.serverTimeMs, startedAt);
        // A second device (or a lost next response) may have already advanced.
        // Adopt the server's newer question without treating convergence as a failure.
        const attempt = response.challenge?.myAttempt;
        if (operation === 'next' && response.error?.code === 'question_mismatch' && response.challenge?.id === id && attempt
          && (attempt.questionNumber > Number(payload.questionNumber) || attempt.status === 'completed')) {
          set({ error: null });
          return response.challenge;
        }
        actionError(response);
        return response.success ? response.challenge || null : null;
      } catch { if (epoch === currentEpoch) set({ error: 'network', errorRetryable: true }); return null; }
      finally { if (epoch === currentEpoch) set({ busy: null }); }
    },
    answer: async (id, questionNumber, answerIndex) => {
      const state = get();
      if (!state.ownerId || state.busy || state.pendingAnswers[id]) return null;
      const pendingAnswer = { challengeId: id, questionNumber, answerIndex };
      const pendingAnswers = { ...state.pendingAnswers, [id]: pendingAnswer };
      persistAnswers(state.ownerId, pendingAnswers); set({ pendingAnswers });
      return get().act('answer', id, { questionNumber, answerIndex });
    },
    retryAnswer: async id => {
      const pending = get().pendingAnswers[id];
      return pending ? get().act('answer', pending.challengeId, { questionNumber: pending.questionNumber, answerIndex: pending.answerIndex }) : null;
    },
  };
});
