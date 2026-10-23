import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {RankArtwork} from '../src/components/competition/RankArtwork';
import {RankGuide} from '../src/components/competition/RankGuide';
import {RankPromotion} from '../src/components/competition/RankPromotion';
import {RANK_TIERS} from '../src/shared/constants/ranks';
import {RANK_ARTWORK_KEYS} from '../src/lib/ranks/artwork';
import {useRankStore} from '../src/stores/rankStore';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery-fonts.css';
import '../src/styles/product-system.css';
import './rank-artwork-harness.css';
const params=new URLSearchParams(location.search);
await prepareFixtureLanguage(params.get('lang')||'en');
useRankStore.setState({tiers:Object.values(RANK_TIERS),lastFetched:Date.now(),fetchRankTiers:async()=>{}});
export function Preview(){const [update,setUpdate]=useState(0);const [promote,setPromote]=useState(false);return <main className="rank-preview">
<header><span>THE RANK COLLECTION</span><h1>Seven ranks. Seven identities.</h1></header>
<div className="rank-preview__controls"><button onClick={()=>setUpdate(update+1)}>Unrelated update {update}</button><button onClick={()=>document.documentElement.classList.toggle('reduced-motion')}>Toggle reduced motion</button><button onClick={()=>setPromote(!promote)}>Preview rank promotion</button></div>
<div className="rank-preview__gallery">{RANK_ARTWORK_KEYS.map(key=><figure key={key}><RankArtwork tier={key}/><figcaption>{RANK_TIERS[key].name}</figcaption></figure>)}</div>
{promote&&<RankPromotion matchId="preview-match" ownerId="preview-owner" change={{oldMmr:1280,newMmr:1310,change:30,globalOldMmr:1290,globalNewMmr:1310,globalChange:20,newRankTier:'gold'}}/>}
<section className="rank-preview__small" aria-label="Small emblems">{RANK_ARTWORK_KEYS.map(key=><RankArtwork key={key} tier={key} motion="quiet"/>)}</section>
<RankGuide tiers={Object.values(RANK_TIERS)} currentTier="silver"/>
<section className="rank-preview__fallbacks" aria-label="Custom and fallback artwork"><RankArtwork tier="gold" asset="/missing-custom-rank.webp" motion="quiet"/><RankArtwork tier="unknown_custom" motion="quiet"/></section>
<div style={{height:1000}} aria-hidden="true"/>
</main>;}
createRoot(document.getElementById('root')!).render(<Preview/>);
