// Disposable browser fixture: every network operation is replaced locally.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import { changeLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/app-styles.css';
import { AnnouncementHome } from '../src/components/announcements/Announcements';
import { AnnouncementScreen } from '../src/screens/AnnouncementScreen';
import nakama from '../src/shared/lib/nakama';
import { useAuthStore } from '../src/stores/authStore';
import { useGameStore } from '../src/stores/gameStore';
import { useTournamentStore } from '../src/stores/tournamentStore';
import type { PlayerAnnouncement } from '../../lib/announcements';
import { loadAnnouncementImage } from '../src/components/announcements/imageCache';

const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
const user={userId:owner,username:'player',displayName:'Player',telegramId:1,photoUrl:'',profile:{mmr:1000,gamesPlayed:2,wins:1,losses:1,draws:0,rankTier:'bronze',peakMmr:1000}};
useAuthStore.setState({user,isAuthenticated:true,isLoading:false});useGameStore.setState({phase:'idle',matchId:null,matchmakingRequested:false,matchJoinInProgress:false});useTournamentStore.setState({readyCheck:null});
const params=new URLSearchParams(location.search);
await changeLanguage(params.get('lang')==='uz'?'uz':'en');
const item:PlayerAnnouncement={id:'33333333-3333-4333-8333-333333333333',revision:1,publishedAt:new Date().toISOString(),viewedAt:null,dismissedAt:null,popupAt:null,expired:false,document:{purpose:'tip',title:{en:'A small step, every day',uz:'Har kuni kichik qadam'},body:{en:'**Today’s tip**\n\n- Read each question carefully.\n- Keep learning.\n\n<script>window.injected=true</script>',uz:'**Bugungi maslahat**\n\n- Savollarni diqqat bilan o‘qing.\n- O‘rganishda davom eting.'},images:[],actions:[{kind:'screen',target:'topics',label:{en:'Explore topics',uz:'Mavzularni ko‘rish'}}],startsAt:null,endsAt:null,popup:params.has('popup')}};
const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;const drawing=canvas.getContext('2d')!;drawing.fillStyle='#e72444';drawing.fillRect(0,0,320,180);const imageData=canvas.toDataURL('image/jpeg',.8);
if(params.has('images'))item.document.images=[{id:'44444444-4444-4444-8444-444444444444',alt:{en:'Learning artwork',uz:'O‘quv rasmi'}}];
type FixturePayload = { view?: string; operation?: string; id?: string; ids?: string[]; actionIndex?: number; offset?: number; cursor?: string | null };
const fixture={calls:[] as {name:string;payload:FixturePayload;owner:string}[],clicked:[] as unknown[],item,items:[item],withdrawn:[] as string[],delayClick:0,delayDismiss:0,imageDelay:0,failHome:false,failDetail:false,failActivity:false,allow:true,readImage:loadAnnouncementImage,
  switchAccount:()=>useAuthStore.setState({user:{...user,userId:other}}),
  game:(phase:string)=>useGameStore.setState({phase:phase as 'idle'}),
  ready:()=>useTournamentStore.setState({readyCheck:{tournamentId:'fixture'} as never}),
};
Object.assign(window,{announcementFixture:fixture});
const fixtureRpc=async(name:string,payload:FixturePayload={}):Promise<unknown>=>{
  const current=useAuthStore.getState().user?.userId;fixture.calls.push({name,payload,owner:current||''});
  if(name==='announcement_media'){if(fixture.imageDelay)await new Promise(resolve=>setTimeout(resolve,fixture.imageDelay));return{dataUrl:imageData};}
  if(name==='announcements_read'){
    if(fixture.failHome&&payload.view==='home'||fixture.failDetail&&payload.view==='detail'||fixture.failActivity&&(payload.view==='activity'||payload.view==='activity_refresh'))throw new Error('offline');
    if(current!==owner)return {items:[],hasMore:false};
    const available=fixture.items.filter(entry=>!fixture.withdrawn.includes(entry.id)).map(entry=>({...entry,expired:!!entry.document.endsAt&&Date.parse(entry.document.endsAt)<=Date.now()}));
    if(payload.view==='activity_refresh')return{items:structuredClone(available.filter(entry=>payload.ids?.includes(entry.id)))};
    if(payload.view==='detail'){const entry=available.find(entry=>entry.id===payload.id);if(!entry)throw new Error('ANNOUNCEMENT_UNAVAILABLE');return{items:[structuredClone(entry)],hasMore:false};}
    if(payload.view==='home')return{items:structuredClone(available.filter(entry=>!entry.expired&&!entry.dismissedAt).slice(0,5)),hasMore:false};
    const start=payload.cursor?available.findIndex(entry=>entry.id===payload.cursor)+1:payload.offset||0;
    const page=available.slice(start,start+30);return{items:structuredClone(page),hasMore:start+30<available.length,nextCursor:page.at(-1)?.id||null};
  }
  if(name==='announcements_interact'){
    const target=fixture.items.find(entry=>entry.id===payload.id);
    if(!target||fixture.withdrawn.includes(target.id))throw new Error('ANNOUNCEMENT_UNAVAILABLE');
    if(payload.operation==='click'&&fixture.delayClick)await new Promise(resolve=>setTimeout(resolve,fixture.delayClick));
    if(payload.operation==='dismiss'&&fixture.delayDismiss)await new Promise(resolve=>setTimeout(resolve,fixture.delayDismiss));
    if(payload.operation==='view')target.viewedAt=new Date().toISOString();
    if(payload.operation==='dismiss')target.dismissedAt=new Date().toISOString();
    if(payload.operation==='popup'){const claimed=!target.popupAt&&!target.viewedAt&&!target.dismissedAt;target.popupAt=new Date().toISOString();return {ok:true,claimed};}
    return {ok:true,action:payload.operation==='click'?target.document.actions[payload.actionIndex ?? 0]:undefined};
  }
  throw new Error('Unexpected fixture RPC '+name);
};
nakama.rpc=fixtureRpc as typeof nakama.rpc;
export function Fixture(){const[view,setView]=useState('home');const[id,setId]=useState<string|undefined>();return <div className="discovery" style={{height:'100dvh',maxWidth:530,margin:'0 auto',background:'white',padding:view==='home'?18:0}}>{view==='home'?<AnnouncementHome allowPopup={fixture.allow} onAction={action=>fixture.clicked.push(action)} onOpenAll={()=>setView('list')}/>:<AnnouncementScreen initialId={id} onOpen={setId} onBack={()=>id?setId(undefined):setView('home')} onAction={action=>fixture.clicked.push(action)}/>}</div>;}
createRoot(document.getElementById('root')!).render(<Fixture/>);
