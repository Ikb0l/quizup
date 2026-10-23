import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery-fonts.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/competition.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/product-system.css';
import '../src/styles/product-motion.css';
import { DiscoveryHeader, TopicCard } from '../src/components/discovery/DiscoveryUI';
import { TabBar, type TabId } from '../src/components/ui/TabBar';
import { useSettingsStore } from '../src/stores/settingsStore';

await prepareFixtureLanguage('en');

export function Fixture() {
  const [activeTab, setActiveTab] = useState<TabId>('play');
  const [selected, setSelected] = useState(false);
  const [switchOn, setSwitchOn] = useState(false);
  const reducedMotion = useSettingsStore(state => state.settings.reducedMotion);

  useEffect(() => {
    document.documentElement.classList.toggle('reduced-motion', reducedMotion);
    return () => document.documentElement.classList.remove('reduced-motion');
  }, [reducedMotion]);

  return <>
    <main className="discovery content-scrollable" id="topics-screen">
      <div className="discovery-wrap">
        <DiscoveryHeader title="Topics" onBack={() => {}} />
        <button className="discovery-chip" aria-pressed={selected} onClick={() => setSelected(value => !value)}>Filter topics</button>
        <button className="discovery-button" onClick={() => {}}>Start practice</button>
        <input className="settings-switch" type="checkbox" role="switch" aria-label="Sound effects" checked={switchOn} onChange={event => setSwitchOn(event.target.checked)} />
        <div className="topic-grid"><TopicCard topic={{ id: 'practice', name: 'Practice topic', icon: 'book' }} onOpen={() => {}} /></div>
        <button onClick={() => useSettingsStore.getState().updateSetting('reducedMotion', !reducedMotion)}>Toggle app motion</button>
      </div>
    </main>
    <TabBar activeTab={activeTab} onTabChange={setActiveTab} />
  </>;
}

createRoot(document.getElementById('root')!).render(<Fixture />);
