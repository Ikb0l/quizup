// Local-only fixture: uses the production picker without requesting application data.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery-fonts.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/product-motion.css';
import '../src/styles/product-clarity.css';
import nakama from '../src/shared/lib/nakama';
import { PlayMatchModal } from '../src/components/PlayMatchModal';
import { DiscoveryHeader } from '../src/components/discovery/DiscoveryUI';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';
import type { Category } from '../src/shared/types/game';

const params = new URLSearchParams(location.search);
const names = params.has('reference') ? ['General Knowledge: Science','General Knowledge: History','General Knowledge: Geography'] : ['Matematika', 'Kimyo', 'Biologiya', 'Fizika', 'English Grammar', 'LVL 3 Reading Vocab', 'Quiz', 'ELS Vocab', 'Geografiya'];
const count = Math.max(0, Math.min(100, Number(params.get('count') || 9)));
const artwork = (window as typeof window & { topicPickerArtwork?: string[] }).topicPickerArtwork;
const roots: Category[] = Array.from({ length: count }, (_, i) => ({
  id: `topic-${i}`, name: params.has('long') ? `${names[i % names.length]}: advanced topics for curious learners` : names[i] || `Practice topic ${i + 1}`,
  parentId: null, questionsPerMatch: 15, timePerQuestion: 15,
  ...(params.has('reference') ? {effectiveRatingPolicy: i === 0 ? 'global' as const : 'topic' as const} : {}),
  ...(params.has('featured') ? {effectiveRatingPolicy: i === 6 ? 'global' as const : 'topic' as const} : {}),
  ...(artwork?.[i] ? { iconUrl: artwork[i] } : {}),
}));
const policies = ['learning', 'topic', 'global'] as const;
const categories: Category[] = [...roots, ...Array.from({ length: count ? Number(params.get('children') ?? 24) : 0 }, (_, i) => ({
  id: `child-${i}`, name: params.has('levels') ? ['Beginner','Intermediate','Advanced'][i] || `Practice chapter ${i + 1}` : `Practice chapter ${i + 1}`, parentId: 'topic-4', questionsPerMatch: 15, timePerQuestion: 15,
  ...(params.has('mixed') ? { effectiveRatingPolicy: policies[i % policies.length] } : params.has('featured') ? {effectiveRatingPolicy:'topic' as const} : {}),
}))];
const calls: unknown[] = [];
let activityRequests = 0;
const fixture = { calls, get activityRequests() { return activityRequests; } };
if (params.has('conduct')) nakama.getSession = () => ({ user_id: 'conduct-preview' } as NonNullable<ReturnType<typeof nakama.getSession>>);
nakama.rpc = async <T,>(name: string): Promise<T> => {
  if (name === 'get_ranked_conduct' && params.has('conduct')) {
    // Deliberately skew the server clock by a day; countdowns use durations.
    const serverTimeMs = Date.now() + 86400000;
    return { serverTimeMs, cooldownUntil: serverTimeMs + Number(params.get('conduct')) * 1000,
      incidents: 1, reason: 'surrender', nextCooldownSeconds: 900 } as T;
  }
  if (name !== 'get_topic_activity') throw new Error('Unexpected fixture request: ' + name);
  activityRequests++;
  if (params.has('activityError')) throw new Error('Activity unavailable');
  return { topics: params.has('active') ? [
    { id: 'topic-0', activeMatches: 4 }, { id: 'child-0', activeMatches: 15 }, { id: 'child-1', activeMatches: 9 },
    { id: 'topic-1', activeMatches: 12 }, { id: 'topic-3', activeMatches: 8 },
    { id: 'topic-5', activeMatches: 6 }, { id: 'topic-6', activeMatches: 2 },
  ] : [], sampled: params.has('sampled'), updatedAt: Date.now() } as T;
};
Object.assign(window, { topicPickerFixture: fixture });
await prepareFixtureLanguage(params.get('lang') || 'en');

export function Fixture() {
  useViewportMetrics();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<{ parentCategory: string; subcategories: string[]; allInCategory: boolean; mode: 'ranked' | 'practice' } | null>(
    params.has('selected') ? { parentCategory: `topic-${params.get('selected')}`, subcategories: [], allInCategory: true, mode: 'ranked' } : null
  );
  return <>
    <main className="discovery arena content-scrollable">
      <div className="discovery-wrap">
        <DiscoveryHeader title="Play" />
        <h1>Choose your next challenge</h1>
        <p>Play your favorite topics with friends.</p>
        <button className="discovery-button" onClick={() => setOpen(true)}>Open play</button>
      </div>
    </main>
    <PlayMatchModal open={open} categories={params.has('loading') || (params.has('error') && !params.has('cached')) ? [] : categories}
      isLoadingCategories={params.has('loading') || params.has('refreshing')} categoriesError={params.has('error') ? 'fixture-error' : null}
      selectedParentCategoryId={selection?.parentCategory} selectedSubcategoryIds={selection?.subcategories}
      selectedAllInCategory={selection?.allInCategory} selectedMode={selection?.mode}
      onRetryLoad={() => calls.push('retry')} onClose={() => setOpen(false)}
      onNavigate={route => calls.push(route)}
      onConfirm={value => { calls.push(value); setSelection(value); setOpen(false); }} />
  </>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
