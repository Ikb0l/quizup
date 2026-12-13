import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { CommunityPost, CommunityComment, CommunityInteraction, CommunityReadRequest, CommunityWriteRequest, CommunityWriteResult } from '../shared/types/community';

export interface CommunityEntry<T = unknown> { data?: T; loading: boolean; error: string | null; stale: boolean; refreshVersion?: number }
interface State {
  ownerId: string | null; version: number; entries: Record<string, CommunityEntry>; pending: Record<string, boolean>;
  setOwner: (id: string | null) => void;
  read: (request: CommunityReadRequest, append?: boolean, force?: boolean) => Promise<void>;
  write: (request: CommunityWriteRequest) => Promise<CommunityWriteResult>;
  invalidate: (clear?: boolean) => void;
  releaseThread: (postId: string) => void;
}
export const communityKey = (request: CommunityReadRequest) => JSON.stringify(Object.entries(request).filter(([,v]) => v !== undefined && v !== null).sort(([a], [b]) => a.localeCompare(b)));
export function communityError(error: unknown) { return String((error as Error)?.message || error).match(/COMMUNITY_[A-Z_]+(?::\d+)?/)?.[0] || 'COMMUNITY_FAILED'; }
let epoch = 0;
let requests: Record<string, number> = {};
type Content = CommunityPost | CommunityComment;
type LocalInteraction = { request: CommunityWriteRequest; sequence: number; pending: boolean; snapshot?: CommunityInteraction };
let changeSequence = 0;
const interactions = new Map<string, LocalInteraction>();
const reads = new Map<symbol, number>();
function pruneInteractions() {
  const oldest = Math.min(...reads.values());
  for (const [key, value] of interactions) if (!value.pending && value.sequence <= oldest) interactions.delete(key);
}
function mapContent(data: unknown, request: CommunityReadRequest, type: 'post' | 'comment', transform: (item: Content) => Content): unknown {
  if (!data || (type === 'post' ? !['post', 'feed'].includes(request.view) : request.view !== 'comments')) return data;
  const payload = data as { post?: Content; items?: Content[]; pinned?: Content[]; anchorRoot?: Content };
  let changed = false;
  const item = (value: Content) => { const next = transform(value); if (next !== value) changed = true; return next; };
  const next = { ...payload,
    ...(payload.post ? { post: item(payload.post) } : {}),
    ...(payload.items ? { items: payload.items.map(item) } : {}),
    ...(payload.pinned ? { pinned: payload.pinned.map(item) } : {}),
    ...(payload.anchorRoot ? { anchorRoot: item(payload.anchorRoot) } : {}),
  };
  return changed ? next : data;
}
function applyInteraction(data: unknown, query: CommunityReadRequest, mutation: LocalInteraction): unknown {
  const { request, snapshot } = mutation;
  let result = mapContent(data, query, request.targetType || 'post', item => {
    if (item.id !== request.targetId) return item;
    if (request.operation === 'bookmark') return { ...item, bookmarked: snapshot?.bookmarked ?? !!request.value };
    const desired = snapshot ? snapshot.myReaction : request.reaction || null;
    const counts = { ...item.reactionCounts };
    if (item.myReaction !== desired) {
      if (item.myReaction) counts[item.myReaction] = Math.max(0, (counts[item.myReaction] || 0) - 1);
      if (desired) counts[desired] = (counts[desired] || 0) + 1;
    }
    return { ...item, myReaction: desired, reactionCounts: snapshot?.reactionCounts || counts };
  });
  // Keep the row under the finger until the server confirms removal from Saved.
  if (request.operation === 'bookmark' && !mutation.pending && query.scope === 'saved' && result) {
    const page = result as { items: CommunityPost[]; pinned?: CommunityPost[] };
    const keep = (item: CommunityPost) => item.id !== request.targetId || item.bookmarked;
    if (page.items.some(item => !keep(item)) || page.pinned?.some(item => !keep(item))) result = { ...page, items: page.items.filter(keep), pinned: page.pinned?.filter(keep) };
  }
  return result;
}
function patchInteraction(entries: State['entries'], mutation: LocalInteraction) {
  return Object.fromEntries(Object.entries(entries).map(([key, entry]) => {
    const query = Object.fromEntries(JSON.parse(key)) as CommunityReadRequest;
    const data = applyInteraction(entry.data, query, mutation);
    const saved = !mutation.pending && mutation.request.operation === 'bookmark' && query.scope === 'saved';
    return [key, data === entry.data && !saved ? entry : { ...entry, data, stale: entry.stale || saved, ...(saved ? { refreshVersion: (entry.refreshVersion || 0) + 1 } : {}) }];
  }));
}
function withoutPost(entries: State['entries'], postId: string) {
  return Object.fromEntries(Object.entries(entries).map(([key, entry]) => {
    const query = Object.fromEntries(JSON.parse(key)) as CommunityReadRequest;
    if (query.view !== 'feed') return [key, entry];
    // Older requests can still contain the post, including when 'more'
    // captured its own copy of the previous page. Discard that snapshot.
    if (entry.loading) {
      requests[key] = (requests[key] || 0) + 1;
      entry = { ...entry, loading: false, stale: true };
    }
    if (!entry.data) return [key, entry];
    const page = entry.data as { items: Content[]; pinned?: Content[] };
    const keep = (item: Content) => item.id !== postId;
    if (page.items.every(keep) && (!page.pinned || page.pinned.every(keep))) return [key, entry];
    return [key, { ...entry, data: { ...page, items: page.items.filter(keep), pinned: page.pinned?.filter(keep) } }];
  }));
}
const empty = (): CommunityEntry => ({ loading: false, error: null, stale: true });
export const useCommunityStore = create<State>((set, get) => ({
  ownerId: null, version: 0, entries: {}, pending: {},
  setOwner: ownerId => { if (get().ownerId === ownerId) return; epoch++; requests = {}; interactions.clear(); reads.clear(); set({ ownerId, entries: {}, pending: {}, version: get().version + 1 }); },
  invalidate: (clear = false) => { requests = {}; if (clear) interactions.clear(); set(state => ({ version: state.version + 1, entries: clear ? {} : Object.fromEntries(Object.entries(state.entries).map(([key, entry]) => [key, { ...entry, stale: true, loading: false }])) })); },
  releaseThread: postId => {
    // Keep scroll positions and the feed, but recheck access and comments on
    // every new visit. Invalidate outstanding responses for the closed thread.
    const entries = { ...get().entries };
    for (const key of Object.keys(entries)) {
      const query = Object.fromEntries(JSON.parse(key)) as CommunityReadRequest;
      if (query.postId !== postId || (query.view !== 'post' && query.view !== 'comments')) continue;
      requests[key] = (requests[key] || 0) + 1;
      delete entries[key];
    }
    set({ entries });
  },
  read: async (request, append = false, force = false) => {
    if (!get().ownerId) return;
    const key = communityKey(request), prior = get().entries[key];
    const payload = Object.fromEntries(JSON.parse(key)) as CommunityReadRequest;
    if (!force && (prior?.loading || (!append && prior?.data && !prior.stale))) return;
    const page = prior?.data as { items: { id: string }[]; nextCursor?: string | null; pinned?: unknown[]; snapshot?: string } | undefined;
    if (append && !page?.nextCursor) return;
    const generation = epoch, version = get().version, serial = requests[key] = (requests[key] || 0) + 1;
    const readToken = Symbol(), started = changeSequence;
    reads.set(readToken, started);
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
      // Slow refreshes and pagination may have started before a tap was committed.
      for (const mutation of interactions.values()) if (mutation.pending || mutation.sequence > started) data = applyInteraction(data, request, mutation);
      set(state => ({ entries: { ...state.entries, [key]: { data, loading: false, error: null, refreshVersion: state.entries[key]?.refreshVersion, stale: state.entries[key]?.refreshVersion !== prior?.refreshVersion } } }));
    } catch (error) {
      if (generation !== epoch || version !== get().version || requests[key] !== serial) return;
      const code = communityError(error);
      set(state => {
        const entries = request.view === 'post' && request.postId && code === 'COMMUNITY_UNAVAILABLE'
          ? withoutPost(state.entries, request.postId) : state.entries;
        const entry = { ...entries[key], ...(/UNAVAILABLE|DISABLED/.test(code) ? { data: undefined } : {}), loading: false, error: code, stale: false };
        return { entries: { ...entries, [key]: entry } };
      });
    } finally { reads.delete(readToken); pruneInteractions(); }
  },
  write: async request => {
    if (!get().ownerId) throw new Error('COMMUNITY_UNAVAILABLE');
    const key = `${request.operation}:${request.targetId || request.postId || ''}`;
    if (get().pending[key]) throw new Error('COMMUNITY_BUSY');
    const generation = epoch;
    let previous: Content | undefined;
    const mutation: LocalInteraction | undefined = ['reaction', 'bookmark'].includes(request.operation) ? { request, sequence: ++changeSequence, pending: true } : undefined;
    if (mutation) {
      for (const [entryKey, entry] of Object.entries(get().entries)) mapContent(entry.data, Object.fromEntries(JSON.parse(entryKey)) as CommunityReadRequest, request.targetType || 'post', item => { if (!previous && item.id === request.targetId) previous = item; return item; });
      interactions.set(key, mutation);
    }
    set(state => ({ pending: { ...state.pending, [key]: true }, ...(mutation ? { entries: patchInteraction(state.entries, mutation) } : {}) }));
    try {
      const result = await nakama.rpc<CommunityWriteResult>('community_write', request);
      if (generation !== epoch) throw new Error('COMMUNITY_ACCOUNT_CHANGED');
      if (mutation) {
        if (interactions.get(key) === mutation) {
          mutation.pending = false; mutation.sequence = ++changeSequence; mutation.snapshot = result.interaction;
          set(state => ({ entries: patchInteraction(state.entries, mutation) }));
        }
      } else {
        if (request.operation === 'post_delete' && request.targetId) {
          const id = request.targetId;
          set(state => ({ entries: withoutPost(state.entries, id) }));
        }
        get().invalidate();
      }
      return result;
    } catch (error) {
      if (generation === epoch && mutation && interactions.get(key) === mutation) {
        mutation.pending = false; mutation.sequence = ++changeSequence;
        if (previous) {
          mutation.request = { ...request, reaction: previous.myReaction, value: (previous as CommunityPost).bookmarked };
          set(state => ({ entries: patchInteraction(state.entries, mutation) }));
        } else interactions.delete(key);
      }
      throw error;
    } finally {
      if (generation === epoch) set(state => ({ pending: { ...state.pending, [key]: false } }));
      pruneInteractions();
    }
  },
}));
export const emptyCommunityEntry = empty();
