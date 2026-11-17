// Local visual study of all real catalogue tiers, including repeated compact instances.
import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { INITIAL_PROGRESSION_CATALOGUE } from '../../server/src/main/progression/catalogue';
import { AwardArtwork } from '../src/components/progression/AwardArtwork';
import { AwardStage } from '../src/components/progression/AwardStage';
import { useSettingsStore } from '../src/stores/settingsStore';
const families = [...new Set(INITIAL_PROGRESSION_CATALOGUE.achievements.map(item => item.family))];
Object.assign(window, { setAwardMotion: (reducedMotion: boolean) => useSettingsStore.setState(state => ({ settings: { ...state.settings, reducedMotion } })) });
// Standalone visual fixture, deliberately mounted here rather than exported as an app component.
// eslint-disable-next-line react-refresh/only-export-components
function Study() {
  return <main><style>{`*{box-sizing:border-box}body{margin:0;padding:30px;background:#f9f6ef;color:#2f4543;font-family:system-ui,sans-serif}h1{font:36px Georgia,serif;margin:0 0 6px}header p{font-size:13px;color:#746c5e;margin-bottom:28px}.family{display:grid;grid-template-columns:180px repeat(4,minmax(0,1fr));gap:16px;border-top:1px solid #ded6c7;padding:20px 0}.family h2{font-size:14px;margin:20px 0}.study-award{text-align:center}.study-award>.art{width:160px;height:160px;margin:auto}.caption{font-size:11px;color:#766d5d}.small{display:flex;align-items:center;justify-content:center;gap:14px;height:60px}.small>span{display:block}.animated{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:16px}.animated .award-stage{min-height:220px}.animated .award-stage__artifact>.art{width:150px;height:150px}@media(max-width:700px){body{padding:15px}.family{grid-template-columns:repeat(2,minmax(0,1fr))}.family h2{grid-column:1/-1}.study-award>.art{width:130px;height:130px}.animated{grid-template-columns:repeat(2,minmax(0,1fr))}}`}</style><header><h1>The award collection</h1><p>Ten families · thirty earned milestones · animated 3D sculptures and matching compact artwork</p></header>
    {families.map(family => <section className="family" key={family}><h2>{INITIAL_PROGRESSION_CATALOGUE.achievements.find(item => item.family === family)?.name.en}</h2>{INITIAL_PROGRESSION_CATALOGUE.achievements.filter(item => item.family === family).map((item, index) => <div className="study-award" key={item.id} data-id={item.id}><div className="art"><AwardArtwork family={family} tier={index + 1} /></div><p className="caption">Tier {index + 1} · {item.threshold.toLocaleString()}</p><div className="small">{[24, 32, 48].map(size => <span key={size} style={{ width: size, height: size }}><AwardArtwork family={family} tier={index + 1} compact /></span>)}</div></div>)}</section>)}
    <h2>Reveal studies</h2><section className="animated">{families.map(family => <AwardStage family={family} animate key={family} className="award-stage--night"><div className="art"><AwardArtwork family={family} tier={2} /></div></AwardStage>)}</section>
  </main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Study /></StrictMode>);
