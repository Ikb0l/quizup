import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AnnouncementsPage from '../src/pages/AnnouncementsPage';
import { useAdminAuthStore } from '../src/stores/authStore';
import adminNakama from '../src/lib/nakama';
import '../src/index.css';
import type { AdminAnnouncement, AnnouncementDocument } from '../../lib/announcements';
const owner='11111111-1111-4111-8111-111111111111';
const admin={userId:owner,isAdmin:true,roleKey:'super_admin',adminLevel:'super_admin',displayName:'Fixture editor',telegramId:1,capabilities:['home_control.view'],featureFlags:[]};
useAdminAuthStore.setState({admin:admin as never,isAuthenticated:true,isLoading:false});
adminNakama.getSession=()=>({user_id:useAdminAuthStore.getState().admin?.userId} as never);
const imageCanvas=document.createElement('canvas');imageCanvas.width=1400;imageCanvas.height=900;const context=imageCanvas.getContext('2d')!;context.fillStyle='#28292b';context.fillRect(0,0,1400,900);context.fillStyle='#ef3450';context.beginPath();context.arc(1050,220,320,0,Math.PI*2);context.fill();context.fillStyle='#fff';context.font='bold 90px sans-serif';context.fillText('One topic.',110,430);context.fillText('A little every day.',110,550);
const demoPhoto=imageCanvas.toDataURL('image/jpeg',.8);
const images=new Map<string,string>();const receipts=new Map<string,unknown>();
type FixturePayload = { view?: string; operation?: string; id?: string; expectedRevision?: number; requestId?: string; document?: AnnouncementDocument; dataUrl?: string };
const fixture={calls:[] as {name:string;payload:FixturePayload}[],items:[] as AdminAnnouncement[],failNext:false,staleNext:false,demoPhoto,
switchAccount:()=>useAdminAuthStore.setState({admin:{...admin,userId:'22222222-2222-4222-8222-222222222222'} as never})};
Object.assign(window,{announcementAdminFixture:fixture});
const fixtureRpc=async(name:string,payload:FixturePayload={}):Promise<unknown>=>{
 fixture.calls.push({name,payload});
 if(name==='admin_announcements_read'){
  if(payload.view==='options')return{topics:[{id:'science',name:'Science'}],seasons:[{id:'44444444-4444-4444-8444-444444444444',name:'Autumn season'}],tournaments:[{id:'55555555-5555-4555-8555-555555555555',name:'Weekend challenge'}]};
  if(payload.view==='users')return{users:[{id:'66666666-6666-4666-8666-666666666666',displayName:'Dilnoza',username:'dilnoza'}]};
  if(payload.view==='history')return{revisions:[]};
  return{items:structuredClone(fixture.items),hasMore:false};
 }
 if(name==='admin_announcements_write'){
  const { id, expectedRevision, document, requestId }=payload;
  if(!id||expectedRevision===undefined||!document||!requestId)throw new Error('Incomplete fixture write');
  if(fixture.failNext){fixture.failNext=false;throw new Error('Network lost');}
  if(fixture.staleNext){fixture.staleNext=false;throw new Error('ANNOUNCEMENT_STALE');}
  if(receipts.has(requestId))return receipts.get(requestId);
  const result={id,revision:expectedRevision+1,publishedRevision:payload.operation==='publish'?expectedRevision+1:null,withdrawn:payload.operation==='withdraw'};
  fixture.items=[{...result,document,published:payload.operation==='publish'?document:null,views:0,clicks:0,updatedAt:new Date().toISOString(),publishedAt:payload.operation==='publish'?new Date().toISOString():null}];receipts.set(requestId,result);return result;
 }
 if(name==='announcement_media'){
  if(payload.operation==='upload'){if(!payload.dataUrl)throw new Error('Missing fixture image');const id=crypto.randomUUID();images.set(id,payload.dataUrl);return{image:{id,width:1280,height:720}};}
  return{dataUrl:images.get(payload.id||'')||demoPhoto};
 }
 throw new Error('Unexpected fixture RPC '+name);
};
adminNakama.rpc=fixtureRpc as typeof adminNakama.rpc;
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><div style={{padding:32}}><AnnouncementsPage/></div></QueryClientProvider>);
