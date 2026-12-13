import { useCallback, useEffect, useState } from 'react';
import type { PlayDestination, PlayScope } from '../lib/playTopics';
import { savedChallengePath } from '../lib/saved-challenges';

export type PlayEntry = {
  topicId?: string;
  mode?: 'ranked' | 'practice';
  scope?: PlayScope;
};
let nextId = 0;

// The picker owns one history entry. Browser Back consumes the sheet, leaving
// the preceding screen's query, filter, and scroll state on its original entry.
export function usePlayEntry() {
  const [entry, setEntry] = useState<(PlayEntry & { id: number }) | null>(null);
  const open = useCallback((options: PlayEntry = {}) => {
    const id = ++nextId;
    window.history.pushState({ ...window.history.state, playPicker: id }, '');
    setEntry({ ...options, id });
  }, []);
  const close = useCallback(() => {
    // A live invite may resolve after Back and a fresh Play entry.
    if (!entry || window.history.state?.playPicker !== entry.id) return;
    setEntry(null);
    window.history.back();
  }, [entry]);
  // Replace the picker entry so Back goes to the actual originating screen.
  // A delayed invitation result must not redirect someone who already left.
  const navigate = useCallback((destination: PlayDestination) => {
    if (!entry || window.history.state?.playPicker !== entry.id) return false;
    const hash = destination.type === 'rankings'
      ? '#/rankings?scope=topic&time=all&topic=' + encodeURIComponent(destination.id)
      : destination.type === 'challenge' ? savedChallengePath(destination.id) : '#/people';
    const origin = window.location.hash || '#/home';
    setEntry(null);
    window.history.replaceState({ discoveryNavigation: true, fromPlay: entry.id,
      ...(destination.type === 'challenge' ? { challengeOrigin: origin } : {}) }, '', hash);
    window.dispatchEvent(new Event('hashchange'));
    return true;
  }, [entry]);
  const current = entry && window.history.state?.playPicker === entry.id;
  useEffect(() => {
    if (!entry) return;
    const sync = () => {
      if (window.history.state?.playPicker !== entry.id) setEntry(null);
    };
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    sync();
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, [entry, current]);
  return { entry: current ? entry : null, open, close, navigate };
}
