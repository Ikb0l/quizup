import { Profiler, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import i18n, { changeLanguage, changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import { AnimatedNumber } from '../src/components/ui/AnimatedNumber';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';
import { useSettingsStore } from '../src/stores/settingsStore';

await prepareFixtureLanguage('en');
useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion: false } }));
const measurements = { counterCommits: 0, renderDurationMs: 0 };
Object.assign(window, { mobilePerformance: measurements });
export function Fixture() {
  const viewport = useViewportMetrics();
  const [value, setValue] = useState(1000);
  const [unrelated, setUnrelated] = useState(0);
  const [showCounters, setShowCounters] = useState(true);
  return <main style={{ padding: 20 }}>
    <Profiler id="counters" onRender={(_, __, actualDuration) => { measurements.counterCommits++; measurements.renderDurationMs += actualDuration; }}>
      {showCounters && [value, value * 2, value * 3].map((total, index) => <p key={index}><AnimatedNumber value={total} duration={1000} /></p>)}
    </Profiler>
    <button onClick={() => setValue(previous => previous + 1000)}>Increase</button>
    <button onClick={() => setValue(previous => previous - 1000)}>Decrease</button>
    <button onClick={() => setUnrelated(previous => previous + 1)}>Unrelated {unrelated}</button>
    <button onClick={() => setShowCounters(previous => !previous)}>Toggle counters</button>
    <button onClick={() => useSettingsStore.getState().updateSetting('reducedMotion', !useSettingsStore.getState().settings.reducedMotion)}>Toggle motion</button>
    <button onClick={() => void changeLanguage(i18n.language === 'en' ? 'uz' : 'en')}>Change language</button>
    <output aria-label="Viewport">{viewport.width} × {viewport.height}</output>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
