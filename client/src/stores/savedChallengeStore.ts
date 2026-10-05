import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { SavedChallenge, SavedChallengeCounts, SavedChallengeOperation, SavedChallengePage, SavedChallengeResponse } from '../shared/types/savedChallenge';

interface PendingAnswer { challengeId: string; questionNumber: number; answerIndex: number }
interface PendingCreate { friendId: string; categoryId: string; requestId: string }
interface SavedChallengeState {
  ownerId: string | null; challenges: SavedChallenge[]; details: Record<string, SavedChallenge>;
  loaded: boolean; loading: boolean; loadingMore: boolean; detailLoading: string | null;
  nextCursor: string | null; listError: string | null; error: string | null; errorRetryable: boolean;
  counts: SavedChallengeCounts | null;
  busy: string | null; clockOffsetMs: number; activeChallengeId: string | null; liveBlockedId: string | null;
  pendingAnswer: PendingAnswer | null;
  setOwner: (ownerId: string | null) => void;
  fetchList: (options?: { append?: boolean; background?: boolean }) => Promise<void>;
  fetchDetail: (id: string, background?: boolean) => Promise<SavedChallenge | null>;
  createChallenge: (friendId: string, categoryId: string) => Promise<SavedChallenge | null>;
  act: (operation: SavedChallengeOperation, id: string, payload?: Record<string, unknown>) => Promise<SavedChallenge | null>;
  answer: (id: string, questionNumber: number, answerIndex: number) => Promise<SavedChallenge | null>;
  retryAnswer: () => Promise<SavedChallenge | null>;
  clearError: () => void; blockLivePlay: () => boolean; guardLivePlay: () => Promise<boolean>; dismissLiveBlock: () => void;
}
const initial = {
  ownerId: null, challenges: [], details: {}, loaded: false, loading: false, loadingMore: false,
  detailLoading: null, nextCursor: null, listError: null, error: null, errorRetryable: true, counts: null,
  busy: null, clockOffsetMs: 0, activeChallengeId: null, liveBlockedId: null, pendingAnswer: null,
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
export const useSavedChallengeStore = create<SavedChallengeState>((set, get) => {
  let epoch = 0;
  let listVersion = 0;
  let detailVersion = 0;
  let mutationVersion = 0;
  let pendingCreate: PendingCreate | null = null;
  const apply = (challenge: SavedChallenge, serverTimeMs: number, startedAt: number) => {
    const current = get();
    mutationVersion++;
    const details = { ...current.details, [challenge.id]: challenge };
    const challenges = current.challenges.some(row => row.id === challenge.id)
      ? current.challenges.map(row => row.id === challenge.id ? challenge : row) : [challenge, ...current.challenges];
    const pending = current.pendingAnswer;
    const clearAnswer = pending?.challengeId === challenge.id &&
      (challenge.myAttempt.status !== 'in_progress' || challenge.myAttempt.phase === 'reveal' || challenge.myAttempt.questionNumber !== pending.questionNumber);
    if (clearAnswer && current.ownerId) writePending(current.ownerId, 'answer', null);
    const previous = current.challenges.find(row => row.id === challenge.id);
    const counts = current.counts && previous ? { ...current.counts } : current.counts;
    if (counts && previous && countKey(previous) !== countKey(challenge)) {
      counts[countKey(previous)] = Math.max(0, counts[countKey(previous)] - 1);
      counts[countKey(challenge)]++;
    }
    set({ details, challenges,
      counts,
      clockOffsetMs: Number.isFinite(serverTimeMs) ? serverTimeMs - (startedAt + Date.now()) / 2 : current.clockOffsetMs,
      activeChallengeId: challenges.find(row => row.myAttempt.status === 'in_progress')?.id || null,
      ...(clearAnswer ? { pendingAnswer: null } : {}),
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
      const answer = ownerId ? readPending<PendingAnswer>(ownerId, 'answer') : null;
      const pendingAnswer = answer && typeof answer.challengeId === 'string' && Number.isInteger(answer.questionNumber) && Number.isInteger(answer.answerIndex) ? answer : null;
      set({ ...initial, ownerId, pendingAnswer });
    },
    clearError: () => set({ error: null }),
    dismissLiveBlock: () => set({ liveBlockedId: null }),
    blockLivePlay: () => {
      const id = get().activeChallengeId;
      if (id) set({ liveBlockedId: id });
      return !!id;
    },
    guardLivePlay: async () => {
      if (!get().ownerId) return false;
      const currentEpoch = epoch;
      const known = get().activeChallengeId;
      if (known) {
        await get().fetchDetail(known, true);
        if (epoch !== currentEpoch) return true;
        if (get().activeChallengeId) return get().blockLivePlay();
      }
      try {
        const status = await nakama.rpc<{ phase: string; challengeId?: string }>('get_matchmaking_status', {});
        if (epoch !== currentEpoch) return true;
        if (status.phase === 'saved_challenge' && status.challengeId) {
          await get().fetchDetail(status.challengeId, true);
          if (epoch !== currentEpoch) return true;
          set({ activeChallengeId: status.challengeId, liveBlockedId: status.challengeId }); return true;
        }
      } catch { /* Admission is also checked by the server if this preliminary status check fails. */ }
      return false;
    },
    fetchList: async (options = {}) => {
      if (!get().ownerId || get().loading || get().loadingMore || (options.append && !get().nextCursor)) return;
      const currentEpoch = epoch, version = ++listVersion, startedAt = Date.now(), currentMutation = mutationVersion;
      const cursor = options.append ? get().nextCursor : null;
      set({ loading: !options.append, loadingMore: !!options.append, ...(options.background ? {} : { listError: null }) });
      try {
        const response = await nakama.rpc<SavedChallengePage>('saved_challenges', { operation: 'list', limit: 30, ...(cursor ? { cursor } : {}) });
        if (epoch !== currentEpoch || version !== listVersion) return;
        if (!response.success) { set({ listError: response.error?.code || 'unavailable' }); return; }
        // Mutations can finish while a head refresh is in flight. Keep their newer detail snapshots.
        const unique = new Map([...(response.openChallenges || []), ...(response.challenges || [])].map(row => [row.id, row]));
        const rows = [...unique.values()].map(row => mutationVersion !== currentMutation && get().details[row.id] ? get().details[row.id] : row);
        const ids = new Set(rows.map(row => row.id));
        const challenges = options.append ? [...get().challenges.filter(row => !ids.has(row.id)), ...rows] : rows;
        if (mutationVersion !== currentMutation) for (const row of get().challenges) if (!ids.has(row.id) && get().details[row.id]) challenges.unshift(row);
        // List entries deliberately omit private attempt questions and review. Do not replace full details with summaries.
        set({ challenges, loaded: true, listError: null, nextCursor: response.nextCursor || null,
          counts: mutationVersion !== currentMutation ? get().counts : response.counts || null,
          clockOffsetMs: Number.isFinite(response.serverTimeMs) ? response.serverTimeMs - (startedAt + Date.now()) / 2 : get().clockOffsetMs,
          activeChallengeId: mutationVersion !== currentMutation ? get().activeChallengeId : response.activeChallengeId || challenges.find(row => row.myAttempt.status === 'in_progress')?.id || null });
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
      if (operation === 'start' && get().activeChallengeId && get().activeChallengeId !== id) { get().blockLivePlay(); return null; }
      const currentEpoch = epoch, startedAt = Date.now(); mutationVersion++; detailVersion++;
      set({ busy: operation, detailLoading: null, error: null });
      try {
        const response = await nakama.rpc<SavedChallengeResponse>('saved_challenges', { operation, challengeId: id, ...payload });
        if (epoch !== currentEpoch) return null;
        if (response.challenge) apply(response.challenge, response.serverTimeMs, startedAt);
        actionError(response);
        return response.success ? response.challenge || null : null;
      } catch { if (epoch === currentEpoch) set({ error: 'network', errorRetryable: true }); return null; }
      finally { if (epoch === currentEpoch) set({ busy: null }); }
    },
    answer: async (id, questionNumber, answerIndex) => {
      const state = get();
      if (!state.ownerId || state.busy || state.pendingAnswer) return null;
      const pendingAnswer = { challengeId: id, questionNumber, answerIndex };
      writePending(state.ownerId, 'answer', pendingAnswer); set({ pendingAnswer });
      return get().act('answer', id, { questionNumber, answerIndex });
    },
    retryAnswer: async () => {
      const pending = get().pendingAnswer;
      return pending ? get().act('answer', pending.challengeId, { questionNumber: pending.questionNumber, answerIndex: pending.answerIndex }) : null;
    },
  };
});
