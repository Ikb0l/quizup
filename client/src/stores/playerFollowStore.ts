import { create } from 'zustand';
import nakama from '../shared/lib/nakama';

export interface PlayerRelation { following: boolean; followsYou: boolean; unavailable?: boolean }
export interface FollowSummary extends PlayerRelation { userId: string; followerCount: number; followingCount: number }
export type FollowDirection = 'followers' | 'following';
export interface FollowPlayer extends PlayerRelation { userId: string; username: string; displayName: string; avatarUrl: string }
interface FollowPage { userId: string; direction: FollowDirection; players: FollowPlayer[]; total: number; nextCursor: string | null }
type FollowError = 'failed' | 'unavailable' | 'limited';
interface FollowState {
  ownerId: string | null;
  relations: Record<string, PlayerRelation | undefined>;
  summaries: Record<string, FollowSummary | undefined>;
  summaryLoading: Record<string, boolean>;
  summaryErrors: Record<string, FollowError | undefined>;
  pendingUserId: string | null;
  saveErrors: Record<string, { code: FollowError; following: boolean } | undefined>;
  listUserId: string | null;
  listName: string;
  direction: FollowDirection;
  players: FollowPlayer[];
  total: number;
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  listError: 'initial' | 'more' | 'unavailable' | null;
  setOwner: (ownerId: string | null) => void;
  fetchSummary: (userId: string, force?: boolean) => Promise<void>;
  setFollowing: (userId: string, following: boolean) => Promise<void>;
  openList: (userId: string, direction: FollowDirection, name?: string) => Promise<void>;
  closeList: () => void;
  fetchList: (append?: boolean) => Promise<void>;
  invalidatePlayer: (userId: string) => Promise<void>;
}

let accountEpoch = 0, listRequest = 0, mutationRevision = 0;
let summaryRequests: Record<string, number> = {};
let relationRevisions: Record<string, number> = {};
let writeRequests: Record<string, number> = {};
const emptyList = () => ({ listUserId: null, listName: '', direction: 'following' as const, players: [], total: 0, nextCursor: null,
  loading: false, loadingMore: false, listError: null });
function followError(error: unknown): FollowError {
  const message = String((error as Error)?.message || '');
  return message.includes('Player unavailable') ? 'unavailable' : /rate limit/i.test(message) ? 'limited' : 'failed';
}

export const usePlayerFollowStore = create<FollowState>((set, get) => ({
  ownerId: null, relations: {}, summaries: {}, summaryLoading: {}, summaryErrors: {}, pendingUserId: null, saveErrors: {},
  ...emptyList(),
  setOwner: (ownerId) => {
    ++accountEpoch; ++listRequest; summaryRequests = {}; relationRevisions = {}; writeRequests = {};
    set({ ownerId, relations: {}, summaries: {}, summaryLoading: {}, summaryErrors: {}, pendingUserId: null, saveErrors: {}, ...emptyList() });
  },
  fetchSummary: async (userId, force = false) => {
    const state = get();
    if (!state.ownerId || state.summaryLoading[userId] || (!force && state.summaries[userId])) return;
    if (state.pendingUserId && (userId === state.pendingUserId || userId === state.ownerId)) return;
    const epoch = accountEpoch;
    const request = summaryRequests[userId] = (summaryRequests[userId] || 0) + 1;
    set({ summaryLoading: { ...state.summaryLoading, [userId]: true }, summaryErrors: { ...state.summaryErrors, [userId]: undefined } });
    try {
      const summary = await nakama.rpc<FollowSummary>('get_player_follows', { userId });
      if (epoch !== accountEpoch || summaryRequests[userId] !== request) return;
      if (summary.userId !== userId) throw new Error('Player identity mismatch');
      set(state => ({ summaries: { ...state.summaries, [userId]: summary },
        relations: { ...state.relations, [userId]: { following: summary.following, followsYou: summary.followsYou } },
        summaryLoading: { ...state.summaryLoading, [userId]: false },
        ...(state.listUserId === userId ? { total: state.direction === 'followers' ? summary.followerCount : summary.followingCount } : {}) }));
    } catch (error) {
      if (epoch !== accountEpoch || summaryRequests[userId] !== request) return;
      const code = followError(error);
      set(state => ({ summaryLoading: { ...state.summaryLoading, [userId]: false }, summaryErrors: { ...state.summaryErrors, [userId]: code },
        ...(code === 'unavailable' ? { summaries: { ...state.summaries, [userId]: undefined },
          relations: { ...state.relations, [userId]: { following: false, followsYou: false, unavailable: true } } } : {}) }));
    }
  },
  setFollowing: async (userId, following) => {
    const state = get();
    if (!state.ownerId || userId === state.ownerId || state.pendingUserId || !state.relations[userId] || state.relations[userId]?.unavailable) return;
    const epoch = accountEpoch;
    relationRevisions[userId] = ++mutationRevision;
    const request = writeRequests[userId] = (writeRequests[userId] || 0) + 1;
    for (const id of [userId, state.ownerId]) summaryRequests[id] = (summaryRequests[id] || 0) + 1;
    set({ pendingUserId: userId, summaryLoading: { ...state.summaryLoading, [userId]: false, [state.ownerId]: false },
      saveErrors: { ...state.saveErrors, [userId]: undefined } });
    try {
      const response = await nakama.rpc<{ userId: string; following: boolean }>('set_player_follow', { targetUserId: userId, following });
      if (epoch !== accountEpoch || writeRequests[userId] !== request) return;
      if (response.userId !== userId || response.following !== following) throw new Error('Follow response mismatch');
      relationRevisions[userId] = ++mutationRevision;
      set(state => ({ pendingUserId: null, relations: { ...state.relations, [userId]: { ...state.relations[userId]!, following } },
        players: !following && state.listUserId === state.ownerId && state.direction === 'following'
          ? state.players.filter(player => player.userId !== userId)
          : !following && state.listUserId === userId && state.direction === 'followers'
            ? state.players.filter(player => player.userId !== state.ownerId) : state.players }));
      await Promise.all([get().fetchSummary(userId, true), get().fetchSummary(state.ownerId, true)]);
    } catch (error) {
      if (epoch !== accountEpoch || writeRequests[userId] !== request) return;
      relationRevisions[userId] = ++mutationRevision;
      set(state => ({ pendingUserId: null, saveErrors: { ...state.saveErrors, [userId]: { code: followError(error), following } } }));
    }
  },
  openList: async (listUserId, direction, listName = '') => {
    if (!get().ownerId) return;
    set({ ...emptyList(), listUserId, direction, listName });
    await get().fetchList();
  },
  closeList: () => { ++listRequest; set(emptyList()); },
  fetchList: async (append = false) => {
    const state = get();
    if (!state.ownerId || !state.listUserId || (append && (!state.nextCursor || state.loading || state.loadingMore))) return;
    const request = ++listRequest;
    const revision = mutationRevision;
    set(append ? { loadingMore: true, listError: null }
      : { loading: true, loadingMore: false, players: [], nextCursor: null, total: 0, listError: null });
    try {
      const response = await nakama.rpc<FollowPage>('list_player_follows', { userId: state.listUserId, direction: state.direction,
        limit: 20, ...(append ? { cursor: state.nextCursor } : {}) });
      if (request !== listRequest) return;
      if (response.userId !== state.listUserId || response.direction !== state.direction) throw new Error('Follow list mismatch');
      const relations = { ...get().relations };
      const players = append ? get().players.slice() : [];
      const known = new Set(players.map(player => player.userId));
      for (const player of response.players) {
        if (get().pendingUserId !== player.userId && (relationRevisions[player.userId] || 0) <= revision) {
          relations[player.userId] = { following: player.following, followsYou: player.followsYou };
        }
        const current = relations[player.userId];
        if (current?.unavailable || (state.listUserId === state.ownerId && state.direction === 'following' && !current?.following)) continue;
        if (!known.has(player.userId)) { players.push({ ...player, ...current }); known.add(player.userId); }
      }
      const summary = get().summaries[state.listUserId];
      const total = mutationRevision !== revision && summary
        ? state.direction === 'followers' ? summary.followerCount : summary.followingCount : response.total;
      set({ players, relations, total, nextCursor: response.nextCursor, loading: false, loadingMore: false });
    } catch (error) {
      if (request !== listRequest) return;
      const unavailable = followError(error) === 'unavailable';
      set({ loading: false, loadingMore: false, listError: unavailable ? 'unavailable' : append ? 'more' : 'initial',
        ...(unavailable ? { players: [], total: 0, nextCursor: null } : {}) });
    }
  },
  invalidatePlayer: async (userId) => {
    const state = get();
    if (!state.ownerId) return;
    ++listRequest;
    relationRevisions[userId] = ++mutationRevision;
    writeRequests[userId] = (writeRequests[userId] || 0) + 1;
    for (const id of [userId, state.ownerId]) summaryRequests[id] = (summaryRequests[id] || 0) + 1;
    set({ relations: { ...state.relations, [userId]: { following: false, followsYou: false, unavailable: true } },
      summaries: { ...state.summaries, [userId]: undefined, [state.ownerId]: undefined },
      summaryLoading: { ...state.summaryLoading, [userId]: false, [state.ownerId]: false },
      summaryErrors: { ...state.summaryErrors, [userId]: 'unavailable', [state.ownerId]: undefined },
      saveErrors: { ...state.saveErrors, [userId]: undefined },
      pendingUserId: state.pendingUserId === userId ? null : state.pendingUserId,
      players: state.players.filter(player => player.userId !== userId), loading: false, loadingMore: false,
      ...(state.listUserId === userId ? { players: [], total: 0, nextCursor: null, listError: 'unavailable' as const } : {}) });
    await get().fetchSummary(state.ownerId, true);
  },
}));
