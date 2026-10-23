import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
await prepareFixtureLanguage('en');
import '../src/index.css';
import '../src/styles/discovery.css';
import '../src/styles/product-system.css';
import '../src/styles/product-motion.css';
import '../src/styles/progression.css';
import { VectorMotion } from '../src/components/ui/VectorMotion';
import { ProgressFill } from '../src/components/ui/ProgressFill';
import { TabBar, type TabId } from '../src/components/ui/TabBar';
import { NotificationsButton } from '../src/components/activity/NotificationsButton';
import { DiscoveryState } from '../src/components/discovery/DiscoveryUI';
import { useNotificationStore } from '../src/stores/notificationStore';
import { useSettingsStore } from '../src/stores/settingsStore';
const style = { padding: 18, border: '1px solid #ded8cd', borderRadius: 14, marginBlock: 18 };
export function Preview() {
  const [liked, like] = useState(false), [saved, save] = useState(false), [selected, select] = useState(false);
  const [progress, setProgress] = useState(.25), [tab, setTab] = useState<TabId>('play'), [render, rerender] = useState(0);
  const reduced = useSettingsStore(state => state.settings.reducedMotion);
  return <main style={{ maxWidth: 600, margin: 'auto', padding: '24px 20px 110px', color: '#293541', background: '#faf7f0', height: '100dvh', overflowY: 'auto' }}>
    <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><h1 style={{ fontSize: 24, fontWeight: 750 }}>Interaction motion</h1><NotificationsButton onClick={() => useNotificationStore.setState({ unreadCount: 0 })} /></header>
    <p style={{ marginTop: 8, fontSize: 14 }}>The real app components. Tap an action to preview its feedback.</p>
    <section style={style}><h2>Reactions and selection</h2><div style={{ display: 'flex', gap: 18, marginTop: 18 }}>
      <button aria-label="Like" aria-pressed={liked} onClick={() => like(!liked)} style={{ minHeight: 48, minWidth: 48, color: liked ? '#bf4c43' : 'inherit' }}><VectorMotion kind="heart" active={liked} animateOnMount={false} size={30} /></button>
      <button aria-label="Save" aria-pressed={saved} onClick={() => save(!saved)} style={{ minHeight: 48, minWidth: 48, color: saved ? '#bf4c43' : 'inherit' }}><VectorMotion kind="bookmark" active={saved} animateOnMount={false} size={28} /></button>
      <button aria-label="Select topic" aria-pressed={selected} onClick={() => select(!selected)} style={{ minHeight: 48, minWidth: 48, color: '#bf4c43' }}>{selected ? <VectorMotion kind="check" size={28} /> : 'Select'}</button>
    </div></section>
    <section style={style}><h2>Learning progress</h2><div className="progression-meter" role="progressbar" aria-label="Preview progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}><ProgressFill fraction={progress} /></div><button style={{ minHeight: 44 }} onClick={() => setProgress(value => value >= 1 ? .1 : Math.min(1, value + .15))}>Add progress</button></section>
    <section data-testid="waiting" style={style}><DiscoveryState loading title="Loading your topics" description="Page motion runs only while this state is visible." /><div style={{ textAlign: 'center' }}><VectorMotion kind="connect" size={32} /></div></section>
    <section style={style}><h2>Controls</h2><div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
      <button style={{ minHeight: 44 }} onClick={() => useNotificationStore.setState(state => ({ unreadCount: state.unreadCount + 1 }))}>New notification</button>
      <button style={{ minHeight: 44 }} onClick={() => useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion: !reduced } }))}>Reduced motion: {reduced ? 'on' : 'off'}</button>
      <button style={{ minHeight: 44 }} onClick={() => rerender(render + 1)}>Unrelated update ({render})</button>
    </div></section>
    <div style={{ height: 800 }} aria-hidden="true" />
    <TabBar activeTab={tab} onTabChange={setTab} onPlayPress={() => setTab('play')} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<Preview />);
