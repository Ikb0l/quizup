import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SeasonControlPanel } from './Control';
import type { SeasonControl } from './contracts';
const { update, query, can }=vi.hoisted(()=>({update:vi.fn(),query:vi.fn(),can:vi.fn()}));
vi.mock('./api',async importOriginal=>({...await importOriginal<typeof import('./api')>(),updateSeasonControl:update,useSeasonControl:query,useSeasonControlAudit:()=>({data:{audit:[],nextCursor:null},isLoading:false,error:null,isFetching:false})}));
vi.mock('../../hooks/useRBAC',()=>({useRBAC:()=>({can})}));
const control:SeasonControl={revision:3,admissionsEnabled:false,applicationEnabled:false,grantsEnabled:false,deliveryEnabled:false,uiEnabled:false,publicationEnabled:false,workerHeartbeatAtMs:null,schemaReady:true,publicationReady:false};
beforeEach(()=>{vi.clearAllMocks();can.mockReturnValue(true);query.mockReturnValue({data:control,isLoading:false,error:null,refetch:vi.fn()});update.mockResolvedValue({...control,revision:4,admissionsEnabled:true});});
function open(){render(<QueryClientProvider client={new QueryClient()}><SeasonControlPanel/></QueryClientProvider>);fireEvent.click(screen.getByRole('button',{name:'Inspect service controls'}));}
it('persists exact independent flags at the expected control revision with an operational reason',async()=>{open();fireEvent.click(screen.getByLabelText('New admissions',{exact:false}));fireEvent.change(screen.getByLabelText('Service control reason'),{target:{value:'Verified rehearsal readiness'}});fireEvent.click(screen.getByRole('button',{name:'Save service controls'}));await waitFor(()=>expect(update).toHaveBeenCalledWith({expectedRevision:3,reason:'Verified rehearsal readiness',publicationEnabled:false,admissionsEnabled:true,applicationEnabled:false,grantsEnabled:false,deliveryEnabled:false,uiEnabled:false}));expect(await screen.findByText('Service controls persisted at revision 4.')).toBeTruthy();});
it('keeps capture protection visible and prevents edits without configure capability',()=>{can.mockReturnValue(false);open();expect(screen.getByText(/Capture for already admitted matches remains enabled/)).toBeTruthy();expect(screen.getByRole('checkbox',{name:/New admissions/}).matches(':disabled')).toBe(true);expect((screen.getByRole('button',{name:'Save service controls'}) as HTMLButtonElement).disabled).toBe(true);});
