import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { CommunityReadRequest, CommunityWriteRequest, CommunityWriteResult } from '../shared/types/community';

export interface CommunityEntry<T = unknown> { data?: T; loading: boolean; error: string | null; stale: boolean }
interface State {
  ownerId: string | null; version: number; entries: Record<string, CommunityEntry>; pending: Record<string, boolean>;
  setOwner: (id: string | null) => void;
  read: (request: CommunityReadRequest, append?: boolean, force?: boolean) => Promise<void>;
  write: (request: CommunityWriteRequest) => Promise<CommunityWriteResult>;
  invalidate: (clear?: boolean) => void;
}
export const communityKey = (request: CommunityReadRequest) => JSON.stringify(Object.entries(request).filter(([,v]) => v !== undefined && v !== null).sort(([a], [b]) => a.localeCompare(b)));
export function communityError(error: unknown) { return String((error as Error)?.message || error).match(/COMMUNITY_[A-Z_]+(?::\d+)?/)?.[0] || 'COMMUNITY_FAILED'; }
let epoch = 0;
let requests: Record<string, number> = {};
const empty = (): CommunityEntry => ({ loading: false, error: null, stale: true });
export const useCommunityStore = create<State>((set, get) => ({
  ownerId: null, version: 0, entries: {}, pending: {},
  setOwner: ownerId => { if (get().ownerId === ownerId) return; epoch++; requests = {}; set({ ownerId, entries: {}, pending: {}, version: get().version + 1 }); },
  invalidate: (clear = false) => { requests = {}; set(state => ({ version: state.version + 1, entries: clear ? {} : Object.fromEntries(Object.entries(state.entries).map(([key, entry]) => [key, { ...entry, stale: true, loading: false }])) })); },
  read: async (request, append = false, force = false) => {
    if (!get().ownerId) return;
    const key = communityKey(request), prior = get().entries[key];
    const payload = Object.fromEntries(JSON.parse(key)) as CommunityReadRequest;
    if (!force && (prior?.loading || (!append && prior?.data && !prior.stale))) return;
    const page = prior?.data as { items: { id: string }[]; nextCursor?: string | null; pinned?: unknown[]; snapshot?: string } | undefined;
    if (append && !page?.nextCursor) return;
    const generation = epoch, version = get().version, serial = requests[key] = (requests[key] || 0) + 1;
    set(state => ({ entries: { ...state.entries, [key]: { ...prior, loading: true, error: null, stale: false } } }));
    try {
      let data = await nakama.rpc<unknown>('community_read', { ...payload, ...(append ? { cursor: page!.nextCursor } : {}) });
      if (generation !== epoch || version !== get().version || requests[key] !== serial) return;
      // Refresh every already-read page so returning to a long feed keeps its reading position.
      if (!append && (request.view === 'feed' || request.view === 'comments') && page && page.items.length > (request.limit || 20)) {
        let refreshed = data as { items: { id: string }[]; nextCursor: string | null };
        const seenCursors = new Set<string>();
        while (refreshed.items.length < page.items.length && refreshed.nextCursor && !seenCursors.has(refreshed.nextCursor)) {
          seenCursors.add(refreshed.nextCursor);
          const next = await nakama.rpc<typeof refreshed>('community_read', { ...payload, cursor: refreshed.nextCursor });
          if (generation !== epoch || version !== get().version || requests[key] !== serial) return;
          const merged = new Map(refreshed.items.map(item => [item.id, item]));
          for (const item of next.items) merged.set(item.id, item);
          refreshed = { ...refreshed, items: [...merged.values()], nextCursor: next.nextCursor };
        }
        data = refreshed;
      }
      if (append) {
        const next = data as { items: { id: string }[] };
        const items = new Map(page!.items.map(item => [item.id, item]));
        for (const item of next.items) items.set(item.id, item);
        data = { ...page, ...next, items: [...items.values()], ...(request.view === 'feed' ? { pinned: page!.pinned || [], snapshot: page!.snapshot } : {}) };
      }
      set(state => ({ entries: { ...state.entries, [key]: { data, loading: false, error: null, stale: false } } }));
    } catch (error) {
      if (generation !== epoch || version !== get().version || requests[key] !== serial) return;
      const code = communityError(error);
      set(state => ({ entries: { ...state.entries, [key]: { ...prior, ...(/UNAVAILABLE|DISABLED/.test(code) ? { data: undefined } : {}), loading: false, error: code, stale: false } } }));
    }
  },
  write: async request => {
    if (!get().ownerId) throw new Error('COMMUNITY_UNAVAILABLE');
    const key = `${request.operation}:${request.targetId || request.postId || ''}`;
    if (get().pending[key]) throw new Error('COMMUNITY_BUSY');
    const generation = epoch;
    set(state => ({ pending: { ...state.pending, [key]: true } }));
    try {
      const result = await nakama.rpc<CommunityWriteResult>('community_write', request);
      if (generation !== epoch) throw new Error('COMMUNITY_ACCOUNT_CHANGED');
      get().invalidate();
      return result;
    } finally {
      if (generation === epoch) set(state => ({ pending: { ...state.pending, [key]: false } }));
    }
  },
}));
export const emptyCommunityEntry = empty();
