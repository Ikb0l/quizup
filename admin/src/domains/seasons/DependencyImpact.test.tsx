import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SeasonDependencyImpact } from './DependencyImpact';
import { fixtureId } from './fixtures.test-support';
const { rpc,can }=vi.hoisted(()=>({rpc:vi.fn(),can:vi.fn()}));
vi.mock('../../lib/rpc',()=>({default:rpc}));vi.mock('../../hooks/useRBAC',()=>({useRBAC:()=>({can})}));
beforeEach(()=>{vi.clearAllMocks();can.mockReturnValue(true);rpc.mockResolvedValue({kind:'topic',id:fixtureId,blocked:true,total:5,message:'Published competition policy is frozen; safe text corrections remain allowed.',references:[{seasonId:fixtureId,seasonNumber:2,name:{en:'Autumn season',uz:'Kuzgi mavsum'},state:'active',admissionsPaused:false,rulesRevision:4,lockedFields:['ratingPolicy','isActive']}]});});
function open(lazy=false){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter><SeasonDependencyImpact kind="topic" id={fixtureId} lazy={lazy}/></MemoryRouter></QueryClientProvider>);}
it('shows the actual published references and protected fields without blocking safe corrections',async()=>{open();expect(await screen.findByText(/Published competition policy is frozen/)).toBeTruthy();expect(screen.getByRole('link',{name:'Autumn season · #2'}).getAttribute('href')).toContain(`season=${fixtureId}`);expect(screen.getByText('Protected fields: ratingPolicy, isActive')).toBeTruthy();expect(screen.getByText('Showing 1 of 5 season references.')).toBeTruthy();});
it('defers catalogue reference queries until requested and avoids unauthorized private reads',async()=>{open(true);expect(rpc).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Check season references'}));await waitFor(()=>expect(rpc).toHaveBeenCalledOnce());});
it('does not call season endpoints without season-view capability',()=>{can.mockReturnValue(false);open();expect(rpc).not.toHaveBeenCalled();expect(screen.queryByText('Published season dependencies')).toBeNull();});
