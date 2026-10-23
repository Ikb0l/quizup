import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import SeasonsPage from './SeasonsPage';
import { fixtureDetail } from '../domains/seasons/fixtures.test-support';
const {rpc}=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('../lib/rpc',()=>({default:rpc}));
vi.mock('../hooks/useRBAC',()=>({useRBAC:()=>({can:(cap:string)=>cap==='seasons.view'})}));
beforeEach(()=>{vi.clearAllMocks();rpc.mockImplementation(async(endpoint,payload)=>{
  if(endpoint==='admin_get_season_control_v2')return {revision:1,admissionsEnabled:false,applicationEnabled:false,grantsEnabled:false,deliveryEnabled:false,uiEnabled:false,publicationEnabled:false,workerHeartbeatAtMs:null,schemaReady:false,publicationReady:false};
  if(endpoint!=='admin_list_seasons_v2')throw Error('Unexpected fixture RPC');
  const base=fixtureDetail().season;const history=payload.states.includes('finalized');
  const seasons = history
    ? payload.cursor
      ? [{...base,id:'older',state:'finalized',name:{en:'Older season',uz:'Eski mavsum'}}]
      : Array.from({length:30},(_,i)=>({...base,id:`past-${i}`,state:'finalized',name:{en:`Past season ${i+1}`,uz:'Oldingi mavsum'}}))
    : [{...base,id:payload.states.includes('active')?'current':'draft',state:payload.states.includes('active')?'active':'draft',name:{en:payload.states.includes('active')?'Current competition':'Draft competition',uz:'Musobaqa'}}];
  return {schemaVersion:1,seasons,nextCursor:history&&!payload.cursor?'20':null,serverNowMs:Date.now()};
});});
function open(){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={['/seasons']}><SeasonsPage/></MemoryRouter></QueryClientProvider>);}
it('distinguishes an unscheduled draft from pending reward delivery',async()=>{
  open();const draft=(await screen.findByText('Draft competition')).closest('tr')!;
  expect(within(draft).getByText('Not scheduled · complete setup')).toBeTruthy();
  expect(within(draft).queryByText('pending',{exact:true})).toBeNull();
  const active=(await screen.findByText('Current competition')).closest('article')!;
  expect(within(active).getByText('Rewards after season ends')).toBeTruthy();
});
it('keeps the current competition visible while independently paging through a full history',async()=>{open();expect(await screen.findByText('Current competition')).toBeTruthy();expect(await screen.findByText('Past season 30')).toBeTruthy();const history=screen.getByRole('heading',{name:'Season history'}).closest('.admin-section')!;fireEvent.click(within(history as HTMLElement).getByRole('button',{name:'Next page'}));expect(await screen.findByText('Older season')).toBeTruthy();expect(screen.getByText('Current competition')).toBeTruthy();expect(screen.getByText('Draft competition')).toBeTruthy();expect(rpc).toHaveBeenCalledWith('admin_list_seasons_v2',expect.objectContaining({states:['finalized','archived','cancelled'],cursor:'20'}),expect.anything());});
it('searches current, upcoming and historical seasons on the server and resets history pagination',async()=>{open();const history=(await screen.findByRole('heading',{name:'Season history'})).closest('.admin-section')!;fireEvent.click(await within(history as HTMLElement).findByRole('button',{name:'Next page'}));await screen.findByText('Older season');fireEvent.change(screen.getByLabelText('Search all seasons'),{target:{value:'autumn'}});await waitFor(()=>expect(rpc.mock.calls.filter(([endpoint,payload])=>endpoint==='admin_list_seasons_v2'&&payload.search==='autumn')).toHaveLength(3));for(const [,payload]of rpc.mock.calls.filter(([endpoint,payload])=>endpoint==='admin_list_seasons_v2'&&payload.search==='autumn'))expect(payload.cursor).toBeUndefined();});
