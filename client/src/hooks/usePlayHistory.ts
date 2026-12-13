import { useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useProgressionStore } from '../stores/progressionStore';
import nakama from '../shared/lib/nakama';
import type { LevelProgress } from '../shared/types/progression';
import type { ArchivedMatch } from '../stores/matchHistoryStore';

const empty: string[] = [];
type Recent = { owner: string; keys: string[]; at: number };

// Read a small, unfiltered page without touching Profile's current history,
// filters or pending review. Keep it in memory only for this signed-in player.
export function usePlayHistory(open: boolean) {
  const owner = useAuthStore(s => s.user?.userId);
  const [recent, setRecent] = useState<Recent | null>(null);
  const enabled = useProgressionStore(s => owner && s.ownerId === owner && s.snapshot?.enabled);
  const progress = useProgressionStore(s => s.topics);
  const load = useProgressionStore(s => s.loadCollection);
  useEffect(() => {
    if (!open || !enabled) return;
    const state = useProgressionStore.getState();
    if (!state.loaded.topics && !state.collectionLoading.topics) void load('topics');
  }, [open, enabled, owner, load]);
  useEffect(() => {
    if (!open || !owner || nakama.getSession()?.user_id !== owner) return;
    if (recent?.owner === owner && Date.now() - recent.at < 15000) return;
    let disposed = false;
    void nakama.rpc<{ matches: ArchivedMatch[] }>('get_match_archive', { limit: 20 }).then(page => {
      if (disposed || nakama.getSession()?.user_id !== owner || !Array.isArray(page?.matches)) return;
      const keys = page.matches.filter(item => item.result !== 'cancelled').map(item => item.category);
      setRecent({ owner, keys, at: Date.now() });
    }).catch(() => { /* The catalogue stays usable if history is unavailable. */ });
    return () => { disposed = true; };
  }, [open, owner, recent]);

  const levels = useMemo(() => {
    const map = new Map<string, LevelProgress>();
    if (enabled) for (const topic of progress) {
      if (topic.archived || !topic.progress?.level) continue;
      map.set(topic.topicId, topic.progress);
      if (topic.categoryKey) map.set(topic.categoryKey, topic.progress);
    }
    return map;
  }, [progress, enabled]);
  return { recent: recent && recent.owner === owner ? recent.keys : empty, levels };
}
