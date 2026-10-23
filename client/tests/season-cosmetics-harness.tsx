import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SEASON_COSMETICS, SEASON_COSMETIC_THEMES, SEASON_EMBLEM_TIERS, type InstalledSeasonCosmetic } from '../../server/src/shared/season-cosmetics';
import { RewardArtwork, IdentityPreview } from '../src/components/progression/ProgressionUI';
import { useSettingsStore } from '../src/stores/settingsStore';
import { useProgressionStore } from '../src/stores/progressionStore';
import type { RewardItem } from '../src/shared/types/progression';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/social.css';
import '../src/styles/progression.css';
import '../src/styles/progression-redesign.css';
import '../src/styles/progression-open-layout.css';
import './season-cosmetics-harness.css';

await prepareFixtureLanguage(new URLSearchParams(location.search).get('lang') || 'en');
const owned: RewardItem[] = SEASON_COSMETICS.map(item => ({ ...item, instanceId: 'season:preview:' + item.id + ':v1', owned: true, equipped: false, topicId: null, topicName: null, permanent: true, requirement: { en: 'Gallery preview', uz: 'To‘plam namunasi' } }));
useProgressionStore.setState({ ownerId: 'preview', rewards: owned });
export function Gallery() {
  const [theme, setTheme] = useState(''), [preview, setPreview] = useState('cosmic'), [tier, setTier] = useState('apprentice');
  const reduced = useSettingsStore(state => state.settings.reducedMotion);
  const selected = owned.filter(item => item.id.startsWith('season_' + preview + '_'));
  const title = selected.find(item => item.id === SEASON_COSMETICS.find(asset => asset.theme === preview && asset.tier === tier)?.id)!;
  return <main className="relic-gallery">
    <header><span className="relic-eyebrow">A SEASON OF DISCOVERY</span><h1>The Scholar’s Relics</h1><p>Seventy treasures. Ten imagined worlds.<br/>Earn your story, then wear it.</p><div className="relic-counts"><span><b>30</b> title emblems</span><span><b>20</b> avatar frames</span><span><b>20</b> profile covers</span></div></header>
    <div className="relic-controls"><label>Explore a world<select aria-label="Explore a world" value={theme} onChange={e => setTheme(e.target.value)}><option value="">All ten worlds</option>{SEASON_COSMETIC_THEMES.map(item => <option key={item.id} value={item.id}>{item.name.en}</option>)}</select></label><button type="button" aria-pressed={reduced} onClick={() => useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion: !state.settings.reducedMotion } }))}>Reduced motion {reduced ? 'on' : 'off'}</button></div>
    <p className="relic-hint">Hover or focus to awaken an artifact. Choose one to preview its world on a profile.</p>
    <div className="relic-worlds">{SEASON_COSMETIC_THEMES.filter(item => !theme || item.id === theme).map((world, index) => <section className="relic-world" key={world.id} data-world={world.id}>
      <div className="relic-world__heading"><span>{String(index + 1).padStart(2,'0')}</span><h2>{world.name.en}</h2><small>7 permanent rewards</small></div>
      <div className="relic-world__emblems">{SEASON_COSMETICS.filter(item => item.theme === world.id && item.kind === 'title').map(item => <GalleryItem key={item.id} item={item} onSelect={() => { setPreview(world.id); setTier(item.tier!); }}/>)}</div>
      <div className="relic-world__items">{SEASON_COSMETICS.filter(item => item.theme === world.id && item.kind !== 'title').map(item => <GalleryItem key={item.id} item={item} onSelect={() => setPreview(world.id)}/>)}</div>
    </section>)}</div>
    <section className="relic-profile"><div><span className="relic-eyebrow">MAKE IT YOURS</span><h2>A world on your profile.</h2><label>Profile theme<select aria-label="Profile theme" value={preview} onChange={e => setPreview(e.target.value)}>{SEASON_COSMETIC_THEMES.map(item => <option key={item.id} value={item.id}>{item.name.en}</option>)}</select></label><label>Emblem tier<select aria-label="Profile emblem tier" value={tier} onChange={e => setTier(e.target.value)}>{SEASON_EMBLEM_TIERS.map(item => <option key={item.id} value={item.id}>{item.name.en}</option>)}</select></label></div><IdentityPreview name="Aziza" avatar="/art/avatars/owl.svg" title={title} frameId={selected.find(item => item.id.endsWith('_crest'))!.instanceId} coverId={selected.find(item => item.id.endsWith('_realm'))!.instanceId} /></section>
    <p className="relic-hint">Artwork preview only. Season rules determine which rewards players earn.</p>
  </main>;
}
function GalleryItem({item,onSelect}: {item: InstalledSeasonCosmetic; onSelect: () => void}) {
 return <button type="button" className={'relic-item is-' + item.kind} data-cosmetic={item.id} onClick={onSelect}>
   <RewardArtwork reward={item} size={168} name="Aziza" avatar="/art/avatars/owl.svg"/>
   <span><strong>{item.name.en}</strong><small>{item.kind === 'title' ? SEASON_EMBLEM_TIERS.find(tier => tier.id === item.tier)?.name.en.toUpperCase() + ' · TITLE EMBLEM' : item.kind === 'frame' ? 'AVATAR FRAME' : 'PROFILE COVER'}</small></span>
 </button>;
}
createRoot(document.getElementById('root')!).render(<Gallery/>);
