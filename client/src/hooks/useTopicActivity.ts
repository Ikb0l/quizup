import { useEffect, useState } from 'react';
import nakama from '../shared/lib/nakama';
import { parseTopicActivity, type TopicActivity } from '../lib/topicActivity';

const REFRESH_MS = 15_000;
let cached: { data: TopicActivity; received: number } | null = null;
let pending: Promise<TopicActivity> | null = null;
function fetchActivity(): Promise<TopicActivity> {
  if (cached && Date.now() - cached.received < REFRESH_MS) return Promise.resolve(cached.data);
  if (!pending) pending = nakama.rpc<unknown>('get_topic_activity', {}).then(parseTopicActivity).then(data => {
    cached = { data, received: Date.now() }; return data;
  }).finally(() => { pending = null; });
  return pending;
}

/** Poll only the open topic list, pause in background, and never block selection. */
export function useTopicActivity(enabled: boolean) {
  const [state, setState] = useState<{ data: TopicActivity | null; loading: boolean; unavailable: boolean }>(() => ({ data: cached?.data ?? null, loading: !cached, unavailable: false }));
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const update = () => {
      if (document.hidden) return;
      void fetchActivity().then(data => {
        if (alive) setState({ data, loading: false, unavailable: false });
      }).catch(() => {
        if (alive) setState({ data: null, loading: false, unavailable: true });
      });
    };
    update();
    const timer = window.setInterval(update, REFRESH_MS);
    document.addEventListener('visibilitychange', update);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, [enabled]);
  return state;
}
