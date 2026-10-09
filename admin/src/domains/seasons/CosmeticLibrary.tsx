import { useState } from 'react';
import { SEASON_COSMETICS, SEASON_COSMETIC_THEMES, SEASON_EMBLEM_TIERS } from '../../../../server/src/shared/season-cosmetics';
import type { SeasonRules } from '../../../../server/src/shared/seasons';
import { SeasonCosmeticImage as SeasonCosmeticArtwork } from '../../../../client/src/components/seasons/SeasonCosmeticImage';
import { addSeasonCosmetics } from './cosmeticLibraryRules';
import { Button, Field, Input, Select } from './components';

export function CosmeticLibrary({ rules, onAdd }: { rules: SeasonRules; onAdd: (patch: Partial<SeasonRules>) => void }) {
  const [theme, setTheme] = useState('solar'), [kind, setKind] = useState('all'), [search, setSearch] = useState('');
  const collection = SEASON_COSMETICS.filter(item => (!theme || item.theme === theme) && (kind === 'all' || item.kind === kind)
    && (item.name.en + ' ' + item.name.uz).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const themeItems = SEASON_COSMETICS.filter(item => item.theme === theme);
  return <details className="season-cosmetic-library" open>
    <summary>Fantasy collection · 70 original rewards</summary>
    <p>10 themes · 30 title emblems · 20 frames · 20 covers. Preview effects on hover or keyboard focus.</p>
    <div className="season-fields">
      <Field label="Reward theme"><Select value={theme} onChange={e => setTheme(e.target.value)}><option value="">All themes</option>{SEASON_COSMETIC_THEMES.map(item => <option key={item.id} value={item.id}>{item.name.en}</option>)}</Select></Field>
      <Field label="Reward type"><Select value={kind} onChange={e => setKind(e.target.value)}><option value="all">All types</option><option value="title">Title emblems</option><option value="frame">Avatar frames</option><option value="cover">Profile covers</option></Select></Field>
      <Field label="Search rewards"><Input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name in English or Uzbek"/></Field>
    </div>
    {theme && <div className="season-cosmetic-library__theme"><Button variant="secondary" disabled={themeItems.every(item => rules.rewards.some(reward => reward.id === item.id))} onClick={() => onAdd(addSeasonCosmetics(rules, themeItems))}>Add theme rewards</Button><small>4 participation milestones, a top-10 frame, a top-3 cover and a Luminary emblem. Requirements remain editable below.</small></div>}
    <p role="status">{collection.length} rewards shown</p>
    <div className="season-cosmetic-library__items">{collection.map(item => {
      const added = rules.rewards.some(reward => reward.id === item.id);
      return <article key={item.id} className={'season-cosmetic-library__item is-' + item.kind}>
        <div className="season-cosmetic-library__art">{item.kind === 'frame' && <img className="season-cosmetic-library__avatar" src="/art/avatars/owl.svg" alt=""/>}<SeasonCosmeticArtwork id={item.id} motion="hover" /></div>
        <div><strong>{item.name.en}</strong><small>{item.kind === 'title' ? (SEASON_EMBLEM_TIERS.find(tier => tier.id === item.tier)?.name.en + ' · Title emblem') : item.kind === 'frame' ? 'Avatar frame' : 'Profile cover'}</small></div>
        <Button variant="secondary" disabled={added} aria-label={added ? `${item.name.en} added` : `Add ${item.name.en}`} onClick={() => onAdd(addSeasonCosmetics(rules, [item]))}>{added ? 'Added' : 'Add reward'}</Button>
      </article>;
    })}</div>
    {!collection.length && <p>No rewards match these filters.</p>}
  </details>;
}
