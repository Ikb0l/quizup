// Synthetic covers and RPCs only. Does not contact a backend or change accounts.
import { StrictMode, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery.css';
import '../src/styles/community.css';
import '../src/styles/arena-theme.css';
import { TopicArtwork } from '../src/components/discovery/DiscoveryUI';
import { CommunityTopicArt } from '../src/components/community/CommunityTopicArt';
import { useCategoryStore } from '../src/stores/categoryStore';
import type { Category } from '../src/shared/types/game';
import nakama from '../src/shared/lib/nakama';
const params = new URLSearchParams(location.search);
const topic: Category = { id: 'physics', databaseId: 'topic-physics', name: 'Physics', icon: 'BOOK', artworkId: '00000000-0000-4000-8000-000000000001' };
const far: Category = { ...topic, id: 'far', artworkId: '00000000-0000-4000-8000-000000000002' };
const changed: Category = { ...topic, artworkId: '00000000-0000-4000-8000-000000000003' };
const broken: Category = { ...topic, artworkId: '00000000-0000-4000-8000-000000000004' };
const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
const paint = canvas.getContext('2d')!;
paint.fillStyle = '#245b69'; paint.fillRect(0, 0, 128, 128);
paint.strokeStyle = '#f4d69a'; paint.lineWidth = 3;
for (const rotation of [0, Math.PI / 3, -Math.PI / 3]) { paint.beginPath(); paint.ellipse(64, 64, 46, 17, rotation, 0, Math.PI * 2); paint.stroke(); }
paint.fillStyle = '#f4d69a'; paint.beginPath(); paint.arc(64, 64, 6, 0, Math.PI * 2); paint.fill();
const dataUrl = canvas.toDataURL('image/jpeg', .8);
const fixture = {
  calls: [] as string[], delayMs: Number(params.get('delay') || 400), fail: params.has('offline'), broken: false,
  commits: [] as { src: string | null; state: string | null }[], remount: () => {}, replace: () => {}, showBroken: () => {},
  ids: { first: topic.artworkId, far: far.artworkId, changed: changed.artworkId, broken: broken.artworkId },
};
Object.assign(window, { __artworkFixture: fixture });
nakama.rpc = (async (name: string, payload: { id: string }) => {
  if (name !== 'category_image') throw new Error('Unexpected fixture RPC ' + name);
  fixture.calls.push(payload.id);
  await new Promise(resolve => setTimeout(resolve, fixture.delayMs));
  if (fixture.fail) throw Error('Fixture offline');
  return { dataUrl: payload.id === broken.artworkId ? 'data:image/jpeg;base64,AAAA' : dataUrl };
}) as typeof nakama.rpc;
useCategoryStore.setState({ categories: [topic] });
export function Preview() {
  const [mount, setMount] = useState(0), [current, setCurrent] = useState(topic);
  useLayoutEffect(() => {
    fixture.commits.push({ src: document.querySelector('[data-testid=cover] img')?.getAttribute('src') ?? null, state: document.querySelector('[data-testid=cover] [data-artwork-state]')?.getAttribute('data-artwork-state') ?? null });
    fixture.remount = () => flushSync(() => setMount(value => value + 1));
    fixture.replace = () => flushSync(() => setCurrent(changed));
    fixture.showBroken = () => flushSync(() => setCurrent(broken));
  }, [mount, current]);
  return <main className="arena discovery" style={{ height: '100dvh', overflowY: 'auto', padding: 24 }}>
    <div style={{ maxWidth: 560, margin: 'auto' }}>
      <h1 style={{ fontSize: 25 }}>Topic artwork</h1><p style={{ marginBlock: 16 }}>Synthetic preview: delayed first load, then cached navigation.</p>
      <button style={{ padding: 14, border: '1px solid currentColor', borderRadius: 12, marginBottom: 24 }} onClick={() => fixture.remount()}>Reopen topics</button>
      <div key={mount} style={{ display: 'flex', gap: 24, alignItems: 'center' }}>
        <div data-testid="cover" style={{ width: 112 }}><TopicArtwork topic={current} priority="high" /><p style={{ marginTop: 8 }}>Physics</p></div>
        <div data-testid="community"><CommunityTopicArt id="topic-physics" name="Physics" topicKey="physics" /></div>
      </div>
      <div data-testid="local" style={{ width: 112, marginTop: 30 }}><TopicArtwork topic={{ ...topic, id: 'grammar', name: 'Grammar', artworkId: null }} /><p style={{ marginTop: 8 }}>Grammar</p></div>
      <div data-testid="empty" style={{ width: 112, marginTop: 30 }}><TopicArtwork topic={{ ...topic, id: 'math', name: 'Math', artworkId: null }} /><p style={{ marginTop: 8 }}>No uploaded cover</p></div>
      <div style={{ height: 1500 }} />
      <div data-testid="far" style={{ width: 112 }}><TopicArtwork topic={far} /><p>Further down</p></div>
    </div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Preview /></StrictMode>);
