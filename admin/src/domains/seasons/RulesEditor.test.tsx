import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DraftEditor } from './RulesEditor';
import { seasonThemePack } from '../../../../server/src/shared/season-automation';
import { fixtureDetail, fixturePreview } from './fixtures.test-support';
const { save, fetchDetail, preview, publish, can } = vi.hoisted(() => ({ save: vi.fn(), fetchDetail: vi.fn(), preview: vi.fn(), publish: vi.fn(), can: vi.fn() }));
vi.mock('./api', async importOriginal => ({ ...(await importOriginal<typeof import('./api')>()), saveSeason: save, fetchSeason: fetchDetail, previewSeason: preview, publishSeason: publish }));
vi.mock('../categories/api', () => ({ useCategoriesListQuery: () => ({ data: { categories: [] }, isLoading: false, error: null }) }));
vi.mock('../../hooks/useRBAC', () => ({ useRBAC: () => ({ can }) }));
beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); can.mockReturnValue(true); save.mockImplementation(async input => { const d = fixtureDetail(); return { ...d, rules: input.rules, season: { ...d.season, revision: input.expectedRevision + 1 } }; }); });
function open(detail = fixtureDetail()) { const onSaved = vi.fn(); const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }); return { ...render(<QueryClientProvider client={client}><DraftEditor detail={detail} onSaved={onSaved}/></QueryClientProvider>), onSaved }; }
it('saves edited input with its expected revision and acknowledges only the returned revision', async () => { open(); fireEvent.change(screen.getByLabelText('Name (EN)'), { target: { value: 'Autumn season' } }); fireEvent.click(screen.getByRole('button',{ name:'Save draft' })); await waitFor(() => expect(save).toHaveBeenCalledOnce()); expect(save.mock.calls[0][0]).toMatchObject({ expectedRevision:7, rules:{ name:{ en:'Autumn season',uz:'Yangi mavsum' } } }); expect(await screen.findByText('Saved revision 8')).toBeTruthy(); });
it('retains unsaved input on stale revision and requires section choices before rebasing', async () => {
  save.mockRejectedValueOnce(new Error('STALE_REVISION')); const latest = fixtureDetail(); latest.season.revision = 8; latest.rules.description.en = 'Another editor description'; fetchDetail.mockResolvedValue(latest);
  open(); fireEvent.change(screen.getByLabelText('Name (EN)'), { target:{ value:'My name' } }); fireEvent.click(screen.getByRole('button',{name:'Save draft'})); fireEvent.click(await screen.findByRole('button',{name:'Compare latest revision'}));
  const apply = await screen.findByRole('button',{name:'Apply reviewed choices'}); expect((apply as HTMLButtonElement).disabled).toBe(true);
  const ownName = document.querySelector('input[name="merge-name"]')!; const descriptionChoices = document.querySelectorAll('input[name="merge-description"]'); fireEvent.click(ownName); fireEvent.click(descriptionChoices[1]); fireEvent.click(apply);
  expect((screen.getByLabelText('Name (EN)') as HTMLInputElement).value).toBe('My name'); expect((screen.getByLabelText('Description (EN)') as HTMLTextAreaElement).value).toBe('Another editor description');
  fireEvent.click(screen.getByRole('button',{name:'Save draft'})); await waitFor(() => expect(save).toHaveBeenCalledTimes(2)); expect(save.mock.calls[1][0]).toMatchObject({ expectedRevision:8, rules:{name:{en:'My name'},description:{en:'Another editor description'}} });
});
it('marks the preview stale after editing and blocks publication until a saved current preview exists', async () => {
  const detail = fixtureDetail(); detail.latestPreview = fixturePreview(detail.rules); open(detail);
  const publishButton = screen.getByRole('button',{name:'Publish…'}); expect((publishButton as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(screen.getByLabelText('Name (EN)'),{target:{value:'Changed after preview'}}); expect((publishButton as HTMLButtonElement).disabled).toBe(true); expect(screen.getByText('Stale — refresh required',{exact:false})).toBeTruthy(); expect(publish).not.toHaveBeenCalled();
});
it('previews and publishes exactly the reviewed persisted revision', async () => {
  const detail = fixtureDetail(); preview.mockResolvedValue(fixturePreview(detail.rules)); publish.mockResolvedValue({...detail,season:{...detail.season,state:'scheduled',revision:8}}); const { onSaved } = open(detail);
  fireEvent.click(screen.getByRole('button',{name:'Validate and refresh preview'})); await waitFor(() => expect(preview).toHaveBeenCalledWith(detail.season.id,7)); fireEvent.click(screen.getByRole('button',{name:'Publish…'})); fireEvent.click(screen.getByRole('button',{name:'Publish reviewed revision 7'})); await waitFor(() => expect(publish).toHaveBeenCalledWith({seasonId:detail.season.id,expectedRevision:7,previewId:'preview-identity'})); expect(onSaved).toHaveBeenCalled();
});
it('does not enable draft mutation controls for view-only administrators', () => { can.mockImplementation(cap => cap === 'seasons.view'); open(); expect(screen.getByLabelText('Name (EN)').matches(':disabled')).toBe(true); expect((screen.getByRole('button',{name:'Save draft'}) as HTMLButtonElement).disabled).toBe(true); expect(screen.queryByRole('button',{name:'Publish…'})).toBeNull(); });
it('duplicates rules into a fresh draft with no participant or grant state', async () => { const detail = fixtureDetail(); const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); render(<QueryClientProvider client={client}><DraftEditor detail={detail} duplicateFromId={detail.season.id} onSaved={vi.fn()}/></QueryClientProvider>); expect((screen.getByLabelText('Name (EN)') as HTMLInputElement).value).toBe('New season copy'); fireEvent.click(screen.getByRole('button',{name:'Save draft'})); await waitFor(() => expect(save).toHaveBeenCalledOnce()); expect(save.mock.calls[0][0]).toMatchObject({expectedRevision:0,duplicateFromId:detail.season.id}); expect(save.mock.calls[0][0]).not.toHaveProperty('participants'); expect(save.mock.calls[0][0]).not.toHaveProperty('metrics'); });
it('invalidates a locally loaded preview when refreshed dependencies change', () => { const detail = fixtureDetail(); detail.latestPreview = fixturePreview(detail.rules); detail.validation = {...detail.latestPreview.validation,dependencyHash:'new-dependency-hash'}; open(detail); expect((screen.getByRole('button',{name:'Publish…'}) as HTMLButtonElement).disabled).toBe(true); });
it('explains cross-section reward errors before saving and explicitly repairs participation thresholds', async () => {
  const detail = fixtureDetail(); detail.rules = {...detail.rules,...seasonThemePack(detail.rules,'solar')};
  const untouched = detail.rules.rewardRules.filter(r => r.basis !== 'participation'); open(detail);
  fireEvent.click(screen.getByRole('button',{name:'Competition'}));
  fireEvent.change(screen.getByLabelText('Qualifying games'),{target:{value:'1'}});
  fireEvent.change(screen.getByLabelText('Distinct opponents'),{target:{value:'1'}});
  expect(screen.getByRole('button',{name:'Edit Rewards →'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Save draft'}));
  expect(save).not.toHaveBeenCalled(); expect(screen.getByRole('alert').textContent).toContain('invalid settings');
  fireEvent.click(screen.getByRole('button',{name:'Fit participation milestones to qualification'}));
  fireEvent.click(screen.getByRole('button',{name:'Save draft'}));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const rewards = save.mock.calls[0][0].rules.rewardRules;
  expect(rewards.filter((r: {basis:string}) => r.basis !== 'participation')).toEqual(untouched);
  expect(rewards.filter((r: {basis:string}) => r.basis === 'participation').every((r: {minimumGames:number;minimumOpponents:number}) => r.minimumGames === 1 && r.minimumOpponents === 1)).toBe(true);
});
