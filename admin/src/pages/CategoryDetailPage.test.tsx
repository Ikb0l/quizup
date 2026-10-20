import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { categorySchema, type CategoryContract } from '../domains/categories/contracts';
import CategoryDetailPage from './CategoryDetailPage';
const live = vi.hoisted(() => ({ categories: [] as CategoryContract[], update: vi.fn(), can: true }));
vi.mock('../domains/categories/api', () => ({
  useCategoriesListQuery: () => ({ data: { categories: live.categories } }),
  useCreateCategoryMutation: () => ({}), useUpdateCategoryMutation: () => ({ mutateAsync: live.update }),
}));
vi.mock('../domains/tournaments/api', () => ({ useTournamentsQuery: () => ({ data: { tournaments: [] } }) }));
vi.mock('../domains/seasons/DependencyImpact', () => ({ SeasonDependencyImpact: () => null }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ can: () => live.can }) }));
vi.mock('../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc: vi.fn().mockResolvedValue({children:3,questions:0,tournaments:0}) } }));
vi.mock('../lib/confirm', () => ({ confirmAction: vi.fn().mockResolvedValue(true) }));
const topic = (id:string, extra={}) => categorySchema.parse({id,categoryKey:id,name:id,questionCount:50,ratingPolicy:'topic',...extra});
const application = (id='parent') => <QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter initialEntries={['/categories/'+id]}><Routes><Route path="/categories/:id" element={<CategoryDetailPage/>}/><Route path="/categories" element={<p>Topic library</p>}/></Routes></MemoryRouter></QueryClientProvider>;
beforeEach(() => {
 live.can=true;live.update.mockReset().mockResolvedValue({success:true});
 live.categories=[topic('parent'),topic('child',{parentId:'parent',revision:2}),topic('nested',{parentId:'child',revision:3}),topic('archived',{parentId:'parent',revision:4,isActive:false}),topic('other')];
});
afterEach(() => vi.restoreAllMocks());
it('a new topic never inherits the question bank or child list of existing root topics', () => {
  render(application('new'));
  expect(screen.getByText('Not ready for play')).toBeTruthy();
  expect(screen.getByText('0 published questions · 10 required.')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Child topics' })).toBeNull();
  expect(screen.queryByRole('checkbox',{name:/Apply this rating policy/})).toBeNull();
});
it('applying a parent policy includes nested and archived subtopics in one save', async () => {
 render(application());
 const option=screen.getByRole('checkbox',{name:/Apply this rating policy/});expect((option as HTMLInputElement).checked).toBe(false);
 expect(screen.getByText(/3 subtopics, including nested and archived/)).toBeTruthy();
 fireEvent.change(screen.getByRole('combobox',{name:/Competitive rating/}),{target:{value:'global'}});fireEvent.click(option);fireEvent.click(screen.getByRole('button',{name:'Save topic'}));
 await waitFor(()=>expect(live.update).toHaveBeenCalledTimes(1));
 expect(live.update.mock.calls[0][0]).toMatchObject({categoryId:'parent',updates:{ratingPolicy:'global',expectedRevision:1},ratingPolicySubtopics:[{id:'child',revision:2},{id:'nested',revision:3},{id:'archived',revision:4}]});
 await screen.findByText('Topic library');
});
it('unchecked parent edits preserve individual subtopic policies and leaves have no bulk control', async () => {
 const view=render(application());fireEvent.change(screen.getByRole('combobox',{name:/Competitive rating/}),{target:{value:'learning'}});
 fireEvent.click(screen.getByRole('checkbox',{name:/Apply this rating policy/}));fireEvent.click(screen.getByRole('checkbox',{name:/Apply this rating policy/}));fireEvent.click(screen.getByRole('button',{name:'Save topic'}));
 await waitFor(()=>expect(live.update).toHaveBeenCalledTimes(1));expect(live.update.mock.calls[0][0]).not.toHaveProperty('ratingPolicySubtopics');view.unmount();render(application('nested'));
 expect(screen.queryByRole('checkbox',{name:/Apply this rating policy/})).toBeNull();
});
it('failed saves retain the selection; accepting the latest revision refreshes the descendant snapshot explicitly', async () => {
 live.update.mockRejectedValueOnce(new Error('EDIT_CONFLICT: Subtopics changed since you selected them.'));
 const view=render(application());fireEvent.click(screen.getByRole('checkbox',{name:/Apply this rating policy/}));
 live.categories=live.categories.map(c=>c.id==='child'?{...c,revision:9}:c);view.rerender(application());fireEvent.click(screen.getByRole('button',{name:'Save topic'}));
 await screen.findByRole('alert');expect(live.update.mock.calls[0][0].ratingPolicySubtopics[0].revision).toBe(2);
 expect((screen.getByRole('checkbox',{name:/Apply this rating policy/}) as HTMLInputElement).checked).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'Review latest settings'}));fireEvent.click(screen.getByRole('button',{name:'Use this revision as the base'}));fireEvent.click(screen.getByRole('button',{name:'Save topic'}));
 await waitFor(()=>expect(live.update).toHaveBeenCalledTimes(2));expect(live.update.mock.calls[1][0].ratingPolicySubtopics[0].revision).toBe(9);
});
it('read-only administrators cannot apply a policy to descendants', () => {
 live.can=false;render(application());expect(screen.getByRole('checkbox',{name:/Apply this rating policy/}).closest('fieldset')?.disabled).toBe(true);
});
it('conflict review waits for refreshed settings before accepting a revision', async () => {
 let finishRefresh!: () => void;
 vi.spyOn(QueryClient.prototype,'invalidateQueries').mockImplementationOnce(() => new Promise<void>(resolve => {finishRefresh=resolve;}));
 live.update.mockRejectedValueOnce(new Error('EDIT_CONFLICT: Subtopics changed.'));
 const view=render(application());fireEvent.click(screen.getByRole('checkbox',{name:/Apply this rating policy/}));fireEvent.click(screen.getByRole('button',{name:'Save topic'}));
 await screen.findByRole('alert');expect((screen.getByRole('button',{name:'Review latest settings'}) as HTMLButtonElement).disabled).toBe(true);
 expect(screen.getByRole('checkbox',{name:/Apply this rating policy/}).closest('fieldset')?.disabled).toBe(true);
 live.categories=live.categories.map(c=>c.id==='child'?{...c,revision:9}:c);view.rerender(application());finishRefresh();
 await waitFor(()=>expect((screen.getByRole('button',{name:'Review latest settings'}) as HTMLButtonElement).disabled).toBe(false));
 fireEvent.click(screen.getByRole('button',{name:'Review latest settings'}));fireEvent.click(screen.getByRole('button',{name:'Use this revision as the base'}));fireEvent.click(screen.getByRole('button',{name:'Save topic'}));
 await waitFor(()=>expect(live.update).toHaveBeenCalledTimes(2));expect(live.update.mock.calls[1][0].ratingPolicySubtopics[0].revision).toBe(9);
});
