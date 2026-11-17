import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SEASON_COSMETICS } from '../../server/src/shared/season-cosmetics';
import { RewardArtwork } from '../src/components/progression/ProgressionUI';
import { useSettingsStore } from '../src/stores/settingsStore';
import { changeLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/social.css';
import '../src/styles/progression.css';
import './frame-gallery.css';

await changeLanguage('en');
const core = [['coral_outline','Coral Outline'],['laurel','Laurel'],['scholar','Scholar'],['centennial','Centennial'],['engraved_bronze','Engraved Bronze'],['silver_quill','Silver Quill'],['laurel_crest','Laurel Crest'],['champion_crown','Champion’s Crown'],['astrolabe','Astrolabe'],['orbiting_stars','Orbiting Stars'],['prism','Prism'],['amethyst_spires','Amethyst Spires'],['living_branches','Living Branches'],['lotus','Lotus'],['solar_halo','Solar Halo'],['eclipse_crown','Eclipse Crown']].map(([id,name])=>({id,name,group:'Progression'}));
const frames = [...core, ...SEASON_COSMETICS.filter(item=>item.kind==='frame').map(item=>({id:item.id,name:item.name.en,group:'Seasons'}))];
export function Gallery() {
  const [selected,setSelected] = useState('season_ember_crest'), [filter,setFilter] = useState('All frames'), [dark,setDark] = useState(false);
  const reduced = useSettingsStore(state=>state.settings.reducedMotion);
  const frame = frames.find(item=>item.id===selected)!;
  return <main className={'frame-gallery'+(dark?' is-dark':'')}>
    <header className="frame-gallery__heading"><div><span className="frame-gallery__eyebrow">BENEFICIAL KNOWLEDGE · THE FRAME COLLECTION</span><h1>Make an entrance.</h1><p>36 recreated frames. A little more character.</p></div><a href="/#/progression/rewards">Open Customize <span aria-hidden="true">↗</span></a></header>
    <section className="frame-gallery__hero" aria-label="Selected frame preview"><div className="frame-gallery__stage"><RewardArtwork reward={{id:selected,kind:'frame'}} size={320} name="Aziza" avatar="/art/avatars/owl.svg" frameMotion="ambient"/></div><div className="frame-gallery__intro"><span className="frame-gallery__eyebrow">{frame.group} · SELECTED FRAME</span><h2>{frame.name}</h2><p>Choose a frame below to see its details and motion.</p><div className="frame-gallery__scale"><div><RewardArtwork reward={{id:selected,kind:'frame'}} size="browse" name="Aziza" avatar="/art/avatars/owl.svg" frameMotion="ambient"/><span>Season reward</span></div><div><RewardArtwork reward={{id:selected,kind:'frame'}} size="browse" name="Aziza" avatar="/art/avatars/owl.svg" frameMotion="ambient"/><span>Customize</span></div></div></div></section>
    <div className="frame-gallery__toolbar"><nav aria-label="Frame source">{['All frames','Progression','Seasons'].map(group=><button key={group} aria-pressed={group===filter} onClick={()=>setFilter(group)}>{group}<span>{group==='All frames'?36:group==='Progression'?16:20}</span></button>)}</nav><div><button aria-pressed={dark} onClick={()=>setDark(!dark)}>{dark?'Light':'Dark'} background</button><button aria-pressed={!reduced} onClick={()=>useSettingsStore.setState(state=>({settings:{...state.settings,reducedMotion:!reduced}}))}>Motion {reduced?'off':'on'}</button></div></div>
    <div className="frame-gallery__grid">{frames.filter(item=>filter==='All frames'||item.group===filter).map((item)=><button className="frame-gallery__item" key={item.id} data-frame-tile={item.id} aria-pressed={selected===item.id} onClick={()=>setSelected(item.id)}><RewardArtwork reward={{id:item.id,kind:'frame'}} size={216} name="Aziza" avatar="/art/avatars/owl.svg" frameMotion="hover"/><strong>{item.name}</strong><small>{item.group} <span aria-hidden="true">↗</span></small></button>)}</div>
    <footer>Preview gallery · Your earned frames and unlock requirements stay the same.</footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Gallery/>);
