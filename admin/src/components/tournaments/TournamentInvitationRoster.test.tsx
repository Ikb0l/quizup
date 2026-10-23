import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import TournamentInvitationRoster from './TournamentInvitationRoster';
const mock=vi.hoisted(()=>({rpc:vi.fn(),owner:'admin-one'}));
vi.mock('../../lib/nakama',()=>({default:{rpc:mock.rpc}}));
vi.mock('../../stores/authStore',()=>({useAdminAuthStore:(selector:(state:{admin:{userId:string}})=>unknown)=>selector({admin:{userId:mock.owner}})}));
const candidate=(userId:string,extra={})=>({userId,displayName:userId,username:userId+'-name',avatarUrl:null,mmr:1500,lastPlayedAt:null,eligible:true,registered:false,invitationStatus:null,...extra});
const roster={invitations:[],total:0,hasMore:false,reservedSlots:2,publicSlots:6,registered:{invited:0,public:0},acceptBy:'2100-01-01',checkInDeadline:'2100-01-02',editable:true};
function view(canManage=true){
 const queryClient=new QueryClient({defaultOptions:{queries:{retry:false}}});
 const content=(manage:boolean)=><QueryClientProvider client={queryClient}><TournamentInvitationRoster tournamentId="event" canManage={manage}/></QueryClientProvider>;
 const rendered=render(content(canManage));
 return {...rendered,queryClient,redraw:(manage=canManage)=>rendered.rerender(content(manage))};
}
beforeEach(()=>{mock.owner='admin-one';mock.rpc.mockReset();mock.rpc.mockImplementation(async(_rpc,payload)=>payload.action==='candidates'?{candidates:[candidate('Eligible'),candidate('Banned',{eligible:false}),candidate('Duplicate',{invitationStatus:'accepted'})],hasMore:false,ratingSource:'global',ratingTopic:null}:payload.action==='invite'?{success:true,changed:1}:roster);});
it('bulk selection excludes ineligible and already invited players, then sends exact reviewed IDs',async()=>{
 view();await screen.findByRole('checkbox',{name:'Select Eligible, Eligible-name'});
 expect(screen.getByRole('checkbox',{name:'Select Banned, Banned-name'}).hasAttribute('disabled')).toBe(true);
 expect(screen.getByRole('checkbox',{name:'Select Duplicate, Duplicate-name'}).hasAttribute('disabled')).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'Select eligible on this page'}));
 fireEvent.click(screen.getByRole('button',{name:'Review 1'}));
 expect(screen.getByText(/2 reserved places remain/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Send 1 invitations'}));
 await screen.findByRole('status');
 expect(mock.rpc).toHaveBeenCalledWith('admin_tournament_invitations',{tournamentId:'event',action:'invite',userIds:['Eligible'],reason:undefined,expectedInvitationRevision:undefined});
});
it('read-only administrators can inspect the roster without seeing player selection or mutation controls',async()=>{
 view(false);await screen.findByText('No invitations yet.');
 expect(screen.queryByRole('button',{name:/Review/})).toBeNull();
 expect(mock.rpc.mock.calls.some(([,payload])=>payload.action==='candidates')).toBe(false);
});
it('closed roster disables picker and replacement after bracket or deadline',async()=>{
 mock.rpc.mockResolvedValue({...roster,editable:false,invitations:[{...candidate('Player'),status:'checked_in',invitedAt:'2026-01-01',acceptedAt:'2026-01-01',checkedInAt:'2026-01-01'}]});
 view();await screen.findByText('Invitation changes are closed for this event.');
 expect(screen.queryByRole('button',{name:'Withdraw invitation'})).toBeNull();expect(screen.queryByRole('textbox',{name:'Find players'})).toBeNull();
});
it('a failed send keeps the reviewed selection available for retry',async()=>{
 const implementation=mock.rpc.getMockImplementation();mock.rpc.mockImplementation(async(rpc,payload)=>{if(payload.action==='invite')throw Error('Account eligibility changed');return implementation?.(rpc,payload);});
 view();fireEvent.click(await screen.findByRole('checkbox',{name:'Select Eligible, Eligible-name'}));fireEvent.click(screen.getByRole('button',{name:'Review 1'}));fireEvent.click(screen.getByRole('button',{name:'Send 1 invitations'}));
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('Account eligibility changed'));
 expect(screen.getByRole('button',{name:'Send 1 invitations'}).hasAttribute('disabled')).toBe(false);
});

it('a review opened earlier cannot withdraw after the authoritative roster closes',async()=>{
 const invitation={...candidate('Player'),revision:1,status:'invited',invitedAt:'2026-01-01',acceptedAt:null,checkedInAt:null};
 const implementation=mock.rpc.getMockImplementation();mock.rpc.mockImplementation(async(rpc,payload)=>!payload.action?{...roster,invitations:[invitation]}:implementation?.(rpc,payload));
 const rendered=view();fireEvent.click(await screen.findByRole('button',{name:'Withdraw invitation'}));
 fireEvent.change(screen.getByRole('textbox',{name:'Reason shown to the player'}),{target:{value:'Wrong player'}});
 act(()=>rendered.queryClient.setQueryData(['admin','tournamentInvitations','event',0],{...roster,editable:false,invitations:[invitation]}));
 await waitFor(()=>expect(screen.queryByRole('textbox',{name:'Reason shown to the player'})).toBeNull());
 expect(screen.queryByRole('button',{name:'Withdraw invitation'})).toBeNull();
 expect(mock.rpc.mock.calls.some(([,payload])=>payload.action==='revoke')).toBe(false);
});

it('role changes discard an open withdrawal and reviewed player selection',async()=>{
 const invitation={...candidate('Player'),revision:1,status:'invited',invitedAt:'2026-01-01',acceptedAt:null,checkedInAt:null};
 const implementation=mock.rpc.getMockImplementation();mock.rpc.mockImplementation(async(rpc,payload)=>!payload.action?{...roster,invitations:[invitation]}:implementation?.(rpc,payload));
 const rendered=view();fireEvent.click(await screen.findByRole('checkbox',{name:'Select Eligible, Eligible-name'}));
 fireEvent.click(screen.getByRole('button',{name:'Review 1'}));fireEvent.click(screen.getByRole('button',{name:'Withdraw invitation'}));
 rendered.redraw(false);
 expect(screen.queryByRole('textbox',{name:'Reason shown to the player'})).toBeNull();
 expect(screen.queryByRole('button',{name:/Send 1/})).toBeNull();
 rendered.redraw(true);await screen.findByRole('checkbox',{name:'Select Eligible, Eligible-name'});
 expect(screen.queryByRole('button',{name:'Review 1'})).toBeNull();
});

it('an old account send completion cannot clear or report success in the new account review',async()=>{
 let resolveSend:(value:{changed:number})=>void=()=>{};
 const sent=new Promise<{changed:number}>(resolve=>{resolveSend=resolve;});
 const implementation=mock.rpc.getMockImplementation();mock.rpc.mockImplementation(async(rpc,payload)=>payload.action==='invite'?sent:implementation?.(rpc,payload));
 const rendered=view();fireEvent.click(await screen.findByRole('checkbox',{name:'Select Eligible, Eligible-name'}));
 fireEvent.click(screen.getByRole('button',{name:'Review 1'}));fireEvent.click(screen.getByRole('button',{name:'Send 1 invitations'}));
 mock.owner='admin-two';rendered.redraw();
 fireEvent.click(await screen.findByRole('checkbox',{name:'Select Eligible, Eligible-name'}));fireEvent.click(screen.getByRole('button',{name:'Review 1'}));
 await act(async()=>{resolveSend({changed:1});await sent;});
 expect(screen.getByRole('button',{name:'Send 1 invitations'})).toBeTruthy();
 expect(screen.queryByRole('status')).toBeNull();
});
