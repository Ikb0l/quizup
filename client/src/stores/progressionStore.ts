import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { AchievementItem, OwnerSnapshot, ProgressionCatalogue, ProgressionPage, ProgressionPreferences, ProgressionSelections, PublicProgression, Receipt, RewardItem, TopicProgress } from '../shared/types/progression';

type Collection = 'achievements' | 'rewards' | 'topics' | 'history';
type PublicSection = 'identity' | 'topics' | 'achievements';
interface ProgressionState {
  ownerId: string | null; generation: number; snapshot: OwnerSnapshot | null; catalogue: ProgressionCatalogue | null;
  loading: boolean; error: boolean; saving: boolean; saveError: 'stale' | 'selection' | 'unavailable' | null;
  achievements: AchievementItem[]; rewards: RewardItem[]; topics: TopicProgress[]; history: Receipt[];
  cursors: Partial<Record<Collection, string | null>>; loaded: Partial<Record<Collection, boolean>>;
  historyFilters: { mode: string; topicId: string }; setHistoryFilters: (filters: Partial<{ mode: string; topicId: string }>) => Promise<void>;
  collectionLoading: Partial<Record<Collection, boolean>>; collectionErrors: Partial<Record<Collection, boolean>>;
  receipts: Record<string, Receipt>; receiptErrors: Record<string, boolean>;
  publicPlayers: Record<string, PublicProgression>; publicErrors: Record<string, boolean>; publicRevision: number;
  setOwner: (id: string | null) => void; refresh: (forceCatalogue?: boolean) => Promise<void>;
  loadCollection: (kind: Collection, append?: boolean) => Promise<void>;
  loadTopicIds: (ids: string[]) => Promise<void>;
  receipt: (query: { matchId?: string; sourceId?: string }) => Promise<Receipt | null>;
  publicPlayer: (userId: string, section?: PublicSection, refresh?: boolean) => Promise<void>; invalidatePublic: () => void;
  save: (changes: { selections?: ProgressionSelections; preferences?: Partial<ProgressionPreferences> }, expectedRevision?: number) => Promise<boolean>;
  acknowledge: (sourceIds: string[]) => Promise<void>;
}
export const receiptKey = (query: { matchId?: string; sourceId?: string }) => query.sourceId ? 'source:' + query.sourceId : 'match:' + query.matchId;
const mergeTopics = (existing: TopicProgress[], incoming: TopicProgress[]) => {
  const merged = new Map(existing.map(topic => [topic.topicId, topic]));
  for (const topic of incoming) {
    const prior = merged.get(topic.topicId);
    if (!prior || (topic.revision ?? 0) >= (prior.revision ?? 0)) merged.set(topic.topicId, topic);
  }
  return [...merged.values()];
};
const collectionRpc: Record<Collection, string> = { achievements: 'list_my_achievements', rewards: 'list_my_rewards', topics: 'get_my_topic_progression', history: 'list_progression_receipts' };
const safeSnapshot = (value: OwnerSnapshot) => !!value && value.schemaVersion === 1 && Number.isSafeInteger(value.revision)
  && !!value.overall && Number.isSafeInteger(value.overall.xp) && value.overall.xp >= 0 && value.overall.level >= 1;
const empty = () => ({ snapshot: null, catalogue: null, loading: false, error: false, saving: false, saveError: null, achievements: [], rewards: [], topics: [], history: [], cursors: {}, loaded: {}, collectionLoading: {}, collectionErrors: {}, historyFilters: { mode: '', topicId: '' }, receipts: {}, receiptErrors: {}, publicPlayers: {}, publicErrors: {} });
export const useProgressionStore = create<ProgressionState>((set, get) => {
  let refreshRequest: Promise<void> | null = null;
  let forceQueued = false;
  let pendingMutation: { key: string; requestId: string } | null = null;
  const sequences: Record<string, number> = {};
  const publicRequests = new Map<string, Promise<void>>();
  const queuedCollections = new Set<Collection>();
  const current = (generation: number) => get().generation === generation && !!get().ownerId;
  const adopt = (snapshot: OwnerSnapshot) => {
    if (!safeSnapshot(snapshot)) throw new Error('PROGRESSION_UNAVAILABLE');
    const prior = get().snapshot;
    if (prior && prior.epochId === snapshot.epochId && prior.revision > snapshot.revision) return;
    if (prior && prior.epochId !== snapshot.epochId) set({ ...empty(), catalogue: get().catalogue });
    set({ snapshot });
    if ((snapshot.enabled || snapshot.collectionEnabled) && prior && prior.epochId === snapshot.epochId && snapshot.revision > prior.revision) {
      for (const kind of ['achievements', 'rewards', 'topics', 'history'] as const) if (get().loaded[kind] || get().collectionLoading[kind]) void get().loadCollection(kind);
    }
  };
  return {
    ...empty(), ownerId: null, generation: 0, publicRevision: 0,
    setOwner: (ownerId) => {
      if (get().ownerId === ownerId) return;
      refreshRequest = null; forceQueued = false; pendingMutation = null; queuedCollections.clear();
      set({ ...empty(), ownerId, generation: get().generation + 1, publicRevision: get().publicRevision + 1 });
    },
    refresh: (forceCatalogue = false) => {
      if (!get().ownerId) return Promise.resolve();
      if (refreshRequest) { if (forceCatalogue) forceQueued = true; return refreshRequest; }
      const generation = get().generation;
      set({ loading: true, error: false });
      const task = (async () => {
        try {
          const [snapshot, catalogue] = await Promise.all([
            nakama.rpc<OwnerSnapshot>('get_my_progression', {}),
            !get().catalogue || forceCatalogue ? nakama.rpc<ProgressionCatalogue>('get_progression_catalog', {}) : Promise.resolve(get().catalogue!),
          ]);
          if (!current(generation)) return;
          if (catalogue.schemaVersion !== 1 || !Array.isArray(catalogue.achievements)) throw new Error('PROGRESSION_UNAVAILABLE');
          adopt(snapshot);
          set({ catalogue, loading: false, error: false });
        } catch {
          if (current(generation)) set({ loading: false, error: true });
        }
      })();
      refreshRequest = task;
      void task.finally(() => { if (refreshRequest === task) { refreshRequest = null; if (forceQueued && current(generation)) { forceQueued = false; void get().refresh(true); } } });
      return task;
    },
    loadCollection: async (kind, append = false) => {
      if (!get().ownerId) return;
      if (get().collectionLoading[kind]) { if (!append) queuedCollections.add(kind); return; }
      if (append && !get().cursors[kind]) return;
      const generation = get().generation, sequence = (sequences[kind] || 0) + 1;
      const requestedRevision = get().snapshot?.revision;
      sequences[kind] = sequence;
      set((state) => ({ collectionLoading: { ...state.collectionLoading, [kind]: true }, collectionErrors: { ...state.collectionErrors, [kind]: false } }));
      try {
        const page = await nakama.rpc<ProgressionPage<AchievementItem | RewardItem | TopicProgress | Receipt>>(collectionRpc[kind], {
          limit: kind === 'achievements' ? 30 : 50, ...(append ? { cursor: get().cursors[kind] } : {}), ...(kind === 'topics' ? { includeArchived: true } : {}), ...(kind === 'history' ? { ...(get().historyFilters.mode ? { mode: get().historyFilters.mode } : {}), ...(get().historyFilters.topicId ? { topicId: get().historyFilters.topicId } : {}) } : {}),
        });
        if (!current(generation) || sequences[kind] !== sequence) return;
        if (get().snapshot?.revision !== requestedRevision) { queuedCollections.add(kind); set(state => ({ collectionLoading: { ...state.collectionLoading, [kind]: false } })); return; }
        if (!Array.isArray(page.items)) throw new Error('PROGRESSION_UNAVAILABLE');
        const prior = append || kind === 'topics' ? get()[kind] : [];
        const key = (item: typeof page.items[number]) => 'instanceId' in item ? item.instanceId : 'id' in item ? item.id : 'sourceId' in item ? item.sourceId : item.topicId;
        const merged = new Map([...prior, ...page.items].map((item) => [key(item), item]));
        set((state) => ({ [kind]: kind === 'topics' ? mergeTopics(get().topics, page.items as TopicProgress[]) : Array.from(merged.values()), cursors: { ...state.cursors, [kind]: page.nextCursor }, loaded: { ...state.loaded, [kind]: true }, collectionLoading: { ...state.collectionLoading, [kind]: false } }));
      } catch {
        if (current(generation) && sequences[kind] === sequence) set((state) => ({ collectionLoading: { ...state.collectionLoading, [kind]: false }, collectionErrors: { ...state.collectionErrors, [kind]: true } }));
      } finally {
        if (current(generation) && sequences[kind] === sequence && queuedCollections.delete(kind)) void get().loadCollection(kind);
      }
    },
    setHistoryFilters: async (filters) => {
      sequences.history = (sequences.history || 0) + 1;
      set(state => ({ historyFilters: { ...state.historyFilters, ...filters }, history: [], cursors: { ...state.cursors, history: null }, collectionLoading: { ...state.collectionLoading, history: false } }));
      await get().loadCollection('history');
    },
    loadTopicIds: async (ids) => {
      if (!get().ownerId || !ids.length) return;
      const generation = get().generation, requested = [...new Set(ids)].slice(0, 50);
      const key = 'topicLookup:' + requested.sort().join(','), sequence = (sequences[key] || 0) + 1;
      sequences[key] = sequence;
      try {
        const page = await nakama.rpc<ProgressionPage<TopicProgress>>('get_my_topic_progression', { topicIds: requested, includeArchived: true, limit: 50 });
        if (!current(generation) || sequences[key] !== sequence) return;
        const topics = mergeTopics(get().topics, page.items);
        set(state => ({ topics, loaded: { ...state.loaded, topics: true }, collectionErrors: { ...state.collectionErrors, topics: false } }));
      } catch {
        if (current(generation) && sequences[key] === sequence) set(state => ({ collectionErrors: { ...state.collectionErrors, topics: true } }));
      }
    },
    receipt: async (query) => {
      if (!get().ownerId) return null;
      const generation = get().generation, key = receiptKey(query), sequence = (sequences[key] || 0) + 1;
      sequences[key] = sequence;
      try {
        const receipt = await nakama.rpc<Receipt>('get_progression_receipt', query);
        if (!current(generation) || sequences[key] !== sequence) return null;
        if (receipt.schemaVersion !== 1 || (receipt.status === 'applied' && !receipt.overall)) throw new Error('PROGRESSION_UNAVAILABLE');
        const prior = get().receipts[key];
        if (prior && prior.revision > receipt.revision) return prior;
        set((state) => ({ receipts: { ...state.receipts, [key]: receipt, ...(receipt.sourceId ? { ['source:' + receipt.sourceId]: receipt } : {}) }, receiptErrors: { ...state.receiptErrors, [key]: false } }));
        // A socket-triggered snapshot refresh may arrive before this receipt.
        // Catalogue changes must still load definitions for newly released rewards.
        const catalogueChanged = !!receipt.catalogueVersion && receipt.catalogueVersion !== get().catalogue?.version;
        if (catalogueChanged || receipt.revision > (get().snapshot?.revision ?? -1)) void get().refresh(catalogueChanged);
        return receipt;
      } catch {
        if (current(generation) && sequences[key] === sequence) set((state) => ({ receiptErrors: { ...state.receiptErrors, [key]: true } }));
        return null;
      }
    },
    publicPlayer: (userId, section = 'identity', refresh = false) => {
      if (!get().ownerId) return Promise.resolve();
      const generation = get().generation, visibilityRevision = get().publicRevision;
      const key = userId + ':' + section, requestKey = generation + ':' + visibilityRevision + ':' + key;
      if (refresh) {
        set(state => {
          const publicPlayers = { ...state.publicPlayers }, publicErrors = { ...state.publicErrors };
          delete publicPlayers[key];
          delete publicErrors[key];
          return { publicPlayers, publicErrors };
        });
      }
      // A user opening the full section needs a fresh permission decision,
      // even when a background preview request is already in flight.
      const pending = publicRequests.get(requestKey);
      if (!refresh && pending) return pending;
      const sequence = (sequences[key] || 0) + 1;
      sequences[key] = sequence;
      const task = (async () => {
        try {
          const player = await nakama.rpc<PublicProgression>('get_player_progression', { userId, section });
          if (!current(generation) || get().publicRevision !== visibilityRevision || sequences[key] !== sequence) return;
          if (player.userId !== userId) throw new Error('PROGRESSION_UNAVAILABLE');
          const currentIdentity = get().publicPlayers[userId + ':identity'];
          if (section !== 'identity' && currentIdentity && player.revision < currentIdentity.revision &&
              (!currentIdentity.visible || !(section === 'topics' ? currentIdentity.canViewTopics : currentIdentity.canViewAchievements))) return;
          if ((get().publicPlayers[key]?.revision ?? -1) > player.revision) return;
          set(state => {
            const publicPlayers = { ...state.publicPlayers, [key]: player };
            // Every section carries the current visibility decision. Stop
            // presenting a previously public identity when access is revoked.
            const identityKey = userId + ':identity';
            const identity = state.publicPlayers[identityKey];
            if (identity && player.revision >= identity.revision && (!player.visible ||
                (section !== 'identity' && ((identity.canViewTopics && !player.canViewTopics) ||
                  (identity.canViewAchievements && !player.canViewAchievements))))) {
              publicPlayers[identityKey] = player;
              if (!player.visible || !player.canViewTopics) delete publicPlayers[userId + ':topics'];
              if (!player.visible || !player.canViewAchievements) delete publicPlayers[userId + ':achievements'];
            }
            return { publicPlayers, publicErrors: { ...state.publicErrors, [key]: false } };
          });
        } catch {
          if (current(generation) && get().publicRevision === visibilityRevision && sequences[key] === sequence) set((state) => {
            const publicPlayers = { ...state.publicPlayers }; delete publicPlayers[key];
            return { publicPlayers, publicErrors: { ...state.publicErrors, [key]: true } };
          });
        }
      })();
      publicRequests.set(requestKey, task);
      void task.finally(() => {
        if (publicRequests.get(requestKey) === task) publicRequests.delete(requestKey);
      });
      return task;
    },
    invalidatePublic: () => set((state) => ({ publicPlayers: {}, publicErrors: {}, publicRevision: state.publicRevision + 1 })),
    save: async (changes, expectedRevision) => {
      const snapshot = get().snapshot;
      if (!get().ownerId || !snapshot || get().saving) return false;
      const generation = get().generation;
      set({ saving: true, saveError: null });
      try {
        const revision = expectedRevision ?? snapshot.revision;
        const key = JSON.stringify({ ...changes, expectedRevision: revision });
        if (pendingMutation?.key !== key) pendingMutation = { key, requestId: crypto.randomUUID() };
        const updated = await nakama.rpc<OwnerSnapshot>('update_progression_profile', { ...changes, expectedRevision: revision, requestId: pendingMutation.requestId });
        if (!current(generation)) return false;
        pendingMutation = null; adopt(updated); set({ saving: false }); get().invalidatePublic();
        return true;
      } catch (error) {
        if (current(generation)) {
          const message = error instanceof Error ? error.message : String(error);
          set({ saving: false, saveError: /STALE_REVISION/i.test(message) ? 'stale' : /INVALID_SELECTION/i.test(message) ? 'selection' : 'unavailable' });
          if (/STALE_REVISION/i.test(message)) await get().refresh();
        }
        return false;
      }
    },
    acknowledge: async (sourceIds) => {
      const generation = get().generation;
      if (!get().ownerId || !sourceIds.length) return;
      try {
        await nakama.rpc('ack_progression_celebrations', { sourceIds: [...new Set(sourceIds)].slice(0, 50) });
        if (!current(generation)) return;
        set((state) => ({ receipts: Object.fromEntries(Object.entries(state.receipts).map(([key, value]) => [key, sourceIds.includes(value.sourceId || '') ? { ...value, acknowledged: true } : value])), history: state.history.map(value => sourceIds.includes(value.sourceId || '') ? { ...value, acknowledged: true } : value) }));
        void get().refresh();
      } catch { /* Acknowledgement is optional and retryable; owned rewards never depend on it. */ }
    },
  };
});
