import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { SeasonRewardReveal, SeasonRewardRevealsResponse } from '../shared/types/seasons';

const storageKey = (owner: string) => 'season-reveal-ack-v1:' + owner;
const receiptId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function readPending(owner: string): string[] {
  try { const value: unknown = JSON.parse(localStorage.getItem(storageKey(owner)) || '[]'); return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && receiptId.test(id)).slice(-200) : []; }
  catch { return []; }
}
function writePending(owner: string, ids: Set<string>) {
  try { if (ids.size) localStorage.setItem(storageKey(owner), JSON.stringify([...ids].slice(-200))); else localStorage.removeItem(storageKey(owner)); }
  catch { /* A denied storage write never prevents receiving or acknowledging a reward. */ }
}
interface RevealStore {
  ownerId: string | null; generation: number; items: SeasonRewardReveal[];
  loading: boolean; loaded: boolean; error: boolean; hasMore: boolean;
  setOwner: (id: string | null) => void; refresh: () => Promise<void>;
  dismiss: (receipts: string[]) => Promise<void>;
}

/** Durable server acknowledgements are authoritative. Locally queued acknowledgements
 * only suppress a dismissed celebration while an offline write is being retried. */
export const useSeasonRewardRevealStore = create<RevealStore>((set, get) => {
  let pending = new Set<string>(), dismissed = new Set<string>();
  let request: Promise<void> | null = null, queued = false;
  const current = (owner: string, generation: number) => get().ownerId === owner && get().generation === generation;
  const blank = { items: [] as SeasonRewardReveal[], loading: false, loaded: false, error: false, hasMore: false };
  return {
    ...blank, ownerId: null, generation: 0,
    setOwner: ownerId => {
      if (ownerId === get().ownerId) return;
      pending = new Set(ownerId ? readPending(ownerId) : []); dismissed = new Set(pending);
      request = null; queued = false;
      set({ ...blank, ownerId, generation: get().generation + 1 });
    },
    refresh: async () => {
      const owner = get().ownerId, generation = get().generation;
      if (!owner) return;
      if (request) { queued = true; return request; }
      set({ loading: true, error: false });
      const work = (async () => {
        try {
          // Bound the retry batch; independent receipts are idempotently acknowledged.
          const acknowledgements = await Promise.all([...pending].slice(0, 12).map(async id => {
            try { const result = await nakama.rpc<{ acknowledged: boolean; receiptId: string }>('ack_season_receipt_v2', { receiptId: id }); return result.acknowledged && result.receiptId === id ? id : null; }
            catch (error) { return String(error).includes('Season receipt not found') ? id : null; }
          }));
          if (!current(owner, generation)) return;
          acknowledgements.forEach(id => { if (id) pending.delete(id); }); writePending(owner, pending);
          const response = await nakama.rpc<SeasonRewardRevealsResponse>('list_unseen_season_rewards_v1', { limit: 12 });
          if (!current(owner, generation)) return;
          if (response.schemaVersion !== 1 || !Array.isArray(response.items) || response.items.length > 12 || typeof response.hasMore !== 'boolean'
            || response.items.some(item => item.state !== 'granted' || !receiptId.test(item.receiptId) || !item.instanceId.startsWith('season:') || !Number.isFinite(item.grantedAtMs))) throw new Error('INVALID_SEASON_REVEAL');
          const seen = new Set<string>();
          const items = response.items.filter(item => { if (seen.has(item.receiptId) || dismissed.has(item.receiptId)) return false; seen.add(item.receiptId); return true; });
          set({ items, loaded: true, loading: false, hasMore: response.hasMore });
        } catch { if (current(owner, generation)) set({ loading: false, error: true }); }
        finally { if (current(owner, generation)) { request = null; if (queued) { queued = false; void get().refresh(); } } }
      })();
      request = work; await work;
    },
    dismiss: async receipts => {
      const owner = get().ownerId; if (!owner) return;
      // Callers pass receipts from confirmed automatic or manually viewed grants.
      for (const id of receipts) if (receiptId.test(id)) { pending.add(id); dismissed.add(id); }
      writePending(owner, pending);
      set({ items: get().items.filter(item => !dismissed.has(item.receiptId)) });
      await get().refresh();
    },
  };
});
