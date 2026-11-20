import { MemoryRouter } from 'react-router-dom';
import { createDefaultOnlineChampionshipSettings } from '../../../../server/src/shared/championship';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ChampionshipWorkspace } from './Championship';
import { fixtureDetail } from './fixtures.test-support';
import { fixtureChampionship, fixtureCandidate } from './championship.test-support';
import type { ChampionshipAdminDetail, ChampionshipCandidate } from './championshipContracts';
const { rpc, can } = vi.hoisted(() => ({ rpc: vi.fn(), can: vi.fn() }));
vi.mock('../../lib/rpc', () => ({ default: rpc }));
vi.mock('../../hooks/useRBAC', () => ({ useRBAC: () => ({ can }) }));
let event: ChampionshipAdminDetail;
let candidates: ChampionshipCandidate[];
beforeEach(() => {
  vi.clearAllMocks(); can.mockReturnValue(true); event = fixtureChampionship(); candidates = [fixtureCandidate()];
  rpc.mockImplementation(async (endpoint: string) => {
    if (endpoint === 'admin_list_categories') return { categories: [{ id: 'private-bank', categoryKey: 'final_bank', name: 'Final bank', isActive: true, tournamentOnly: true }] };
    if (endpoint === 'admin_list_season_championship_candidates_v1') return { candidates, nextCursor: null };
    if (endpoint === 'admin_get_season_championship_v1' || endpoint.startsWith('admin_review_') || endpoint.startsWith('admin_operate_') || endpoint.startsWith('admin_save_')) return event;
    throw new Error(`Unexpected request ${endpoint}`);
  });
});
function open(state: 'draft' | 'finalized' = 'finalized') {
  const season = fixtureDetail(); season.season.state = state; season.season.outcomeRevision = state === 'finalized' ? 1 : 0;
  if (event.config) { event.config.eventStartsAtMs = season.rules.endsAtMs + 7 * 86400000; event.config.eventEndsAtMs = null; event.config.rsvpDeadlineMs = season.rules.endsAtMs + 3 * 86400000; }
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter><ChampionshipWorkspace season={season}/></MemoryRouter></QueryClientProvider>);
}
it('keeps event publication disabled until the online season is public', async () => {
  event = fixtureChampionship('draft'); open('draft');
  expect((await screen.findByRole('button', { name: 'Review and publish event' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText('Publish the season before publishing its final details.')).toBeTruthy();
});
it('does not request private candidate, prize or audit data without permission', async () => {
  can.mockImplementation((capability: string) => capability === 'seasons.view'); open();
  fireEvent.click(await screen.findByRole('button', { name: 'Qualification' }));
  expect(screen.getByText('Private qualification review requires seasons.review permission.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Prize delivery' }));
  fireEvent.click(screen.getByRole('button', { name: 'Activity' }));
  expect(rpc.mock.calls.map(call => call[0])).toEqual(['admin_get_season_championship_v1']);
});
it('sends the selected candidate revision and recorded reason after explicit review', async () => {
  candidates[0].revision = 11; open();
  fireEvent.click(await screen.findByRole('button', { name: 'Qualification' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Verify' }));
  const submit = screen.getByRole('button', { name: 'Verify and update invitations' });
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value: 'Identity checked at registration' } }); fireEvent.click(submit);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_review_season_championship_candidate_v1', expect.objectContaining({ userId: candidates[0].userId, expectedRevision: 11, decision: 'verified', reason: 'Identity checked at registration', operationId: expect.any(String) }), expect.anything(), 30000));
});
it('retries only remaining candidates after a partial batch failure', async () => {
  candidates.push(fixtureCandidate({ userId: '50000000-0000-4000-8000-000000000012', displayName: 'Jamshid Aliyev', qualificationOrder: 2 }));
  let failSecond = true;
  rpc.mockImplementation(async (endpoint: string, input: { userId?: string }) => {
    if (endpoint === 'admin_list_season_championship_candidates_v1') return { candidates, nextCursor: null };
    if (endpoint === 'admin_review_season_championship_candidate_v1' && input.userId === candidates[1].userId && failSecond) { failSecond = false; throw new Error('Temporary network failure'); }
    return event;
  });
  open(); fireEvent.click(await screen.findByRole('button', { name: 'Qualification' }));
  fireEvent.click(await screen.findByLabelText('Select all awaiting review on this page')); fireEvent.click(screen.getByRole('button', { name: 'Verify selected (2)' }));
  fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value: 'Both identity records checked' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify and update invitations' }));
  await screen.findByText('Connection interrupted. Refresh to check the current status.');
  fireEvent.click(screen.getByRole('button', { name: 'Verify and update invitations' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const writes = rpc.mock.calls.filter(call => call[0] === 'admin_review_season_championship_candidate_v1').map(call => call[1]);
  expect(writes.map(p => p.userId)).toEqual([candidates[0].userId, candidates[1].userId, candidates[1].userId]);
  expect(writes[1].operationId).toBe(writes[2].operationId);
});
it('loads every checked-in page and blocks duplicate final places', async () => {
  event = fixtureChampionship('check_in'); const second = fixtureCandidate({ userId: '50000000-0000-4000-8000-000000000012', displayName: 'Jamshid Aliyev', invitation: 'checked_in' });
  rpc.mockImplementation(async (endpoint: string, input: { cursor?: string }) => endpoint === 'admin_list_season_championship_candidates_v1' ? { candidates: input.cursor ? [second] : candidates, nextCursor: input.cursor ? null : 'next-page' } : event);
  open(); fireEvent.click(await screen.findByRole('button', { name: 'Final results' }));
  fireEvent.change(await screen.findByLabelText('Finish place for Aziza Karimova'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Finish place for Jamshid Aliyev'), { target: { value: '1' } });
  expect((screen.getByRole('button', { name: 'Review 2 final results' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Finish place for Jamshid Aliyev'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review 2 final results' }));
  fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value: 'Official finish places confirmed' } }); fireEvent.click(screen.getByRole('button', { name: 'Publish final results' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_operate_season_championship_v1', expect.objectContaining({ expectedRevision: 3, operation: 'publish_results', results: [{ userId: candidates[0].userId, place: 1 }, { userId: second.userId, place: 2 }] }), expect.anything(), 30000));
});
it('blocks roster writes and final results after the source season is corrected', async () => {
  event = fixtureChampionship('check_in'); event.cutoff!.sourceChanged = true; open();
  fireEvent.click(await screen.findByRole('button', { name: 'Qualification' })); await screen.findByText('Aziza Karimova', { exact: false });
  expect(screen.queryByRole('button', { name: 'Verify' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Final results' }));
  expect(screen.getByText('Final results are paused because the source season was corrected after qualification.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Review .* final result/ })).toBeNull();
});

it('saves unfinished bilingual venue details as a draft while keeping publication blocked', async () => {
  event = fixtureChampionship('draft'); event.config!.venue = { en: '', uz: '' }; open('draft');
  fireEvent.change(await screen.findByLabelText('Event title (EN)'), { target: { value: 'October final draft' } });
  fireEvent.change(screen.getByLabelText('Event setup reason'), { target: { value: 'Venue booking still pending' } });
  const save = screen.getByRole('button', { name: 'Save event draft' }); expect((save as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByRole('button', { name: 'Review and publish event' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(save);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_save_season_championship_v1', expect.objectContaining({ config: expect.objectContaining({ venue: { en: '', uz: '' } }) }), expect.anything(), 30000));
});

it('saves configurable online finals with standard bracket sizes and a custom invitation count', async () => {
  event = fixtureChampionship('draft');
  event.config = { ...event.config!, delivery: 'online', capacity: 128, online: { ...createDefaultOnlineChampionshipSettings(128), topicKey: 'final_bank' } };
  open();
  const places = await screen.findByLabelText('Tournament places');
  expect(Array.from((places as HTMLSelectElement).options).map(option => option.value)).toEqual(['8','16','32','64','128','custom']);
  fireEvent.change(places, { target: { value: '8' } });
  expect((screen.getByLabelText('Minimum confirmed players') as HTMLInputElement).value).toBe('8');
  fireEvent.change(places, { target: { value: 'custom' } });
  fireEvent.change(screen.getByLabelText('Custom invitation limit'), { target: { value: '100' } });
  fireEvent.change(screen.getByLabelText('Bracket format'), { target: { value: 'double_elimination' } });
  fireEvent.change(screen.getByLabelText('Start control'), { target: { value: 'manual' } });
  fireEvent.change(screen.getByLabelText('Result publication'), { target: { value: 'review' } });
  expect(screen.queryByLabelText('Venue (EN)')).toBeNull();
  fireEvent.change(screen.getByLabelText('Event setup reason'), { target: { value: 'Configure reviewed double elimination final' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save event draft' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_save_season_championship_v1', expect.objectContaining({ config: expect.objectContaining({ delivery: 'online', capacity: 100,
    online: expect.objectContaining({ format: 'double_elimination', startMode: 'manual', resultsMode: 'review', minParticipants: 8 }) }) }), expect.anything(), 30000));
});
it('online result review imports the engine results without requesting finish-place inputs', async () => {
  event = fixtureChampionship('check_in');
  event.config = { ...event.config!, delivery: 'online', online: { ...createDefaultOnlineChampionshipSettings(), operationsPolicy: undefined, resultsMode: 'review' } };
  event.online = { tournamentId: 'tournament-final', status: 'results_review', tournamentStatus: 'completed', entrants: 8, minimumEntrants: 2, reason: null };
  open(); fireEvent.click(await screen.findByRole('button', { name: 'Final results' }));
  expect(screen.queryByLabelText(/Finish place for/)).toBeNull();
  expect(screen.getByRole('link', { name: /Review bracket/ }).getAttribute('href')).toBe('/tournaments/tournament-final');
  fireEvent.click(screen.getByRole('button', { name: 'Publish recorded tournament results' }));
  fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value: 'Checked the recorded tournament finishes' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish results' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_operate_season_championship_v1', expect.objectContaining({ operation: 'sync_online_results' }), expect.anything(), 30000));
  expect(rpc.mock.calls.some(call => call[0] === 'admin_list_season_championship_candidates_v1')).toBe(false);
});

it('keeps one publication action for managed finals and preserves the saved schedule contract', async () => {
  event = fixtureChampionship('check_in');
  const online = createDefaultOnlineChampionshipSettings(8);
  online.resultsMode = 'review'; online.operationsPolicy!.publication = 'manual';
  event.config = { ...event.config!, delivery: 'online', online };
  event.online = { tournamentId: 'managed-final', status: 'results_review', tournamentStatus: 'in_progress', entrants: 8, minimumEntrants: 2, reason: null };
  open(); fireEvent.click(await screen.findByRole('button', { name: 'Final results' }));
  expect(screen.queryByRole('button', { name: 'Publish recorded tournament results' })).toBeNull();
  expect(screen.getByRole('link', { name: /Review bracket/ }).getAttribute('href')).toBe('/tournaments/managed-final');
  expect(screen.getByText(/Medals and prize records are then created automatically/)).toBeTruthy();
});
it('keeps publication and timezone aligned while editing the shared season schedule', async () => {
  event = fixtureChampionship('draft');
  event.config = { ...event.config!, delivery: 'online', online: { ...createDefaultOnlineChampionshipSettings(8), topicKey: 'final_bank' } };
  open(); await screen.findByLabelText('Result publication');
  fireEvent.change(screen.getByLabelText('Result publication'), { target: { value: 'review' } });
  fireEvent.change(screen.getByLabelText('Event timezone'), { target: { value: 'UTC' } });
  fireEvent.change(screen.getByLabelText('Event schedule'), { target: { value: 'multi_day' } });
  fireEvent.change(screen.getByLabelText('Event setup reason'), { target: { value: 'Review daily championship schedule' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save event draft' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_save_season_championship_v1', expect.objectContaining({ config: expect.objectContaining({ timezone: 'UTC', online: expect.objectContaining({ resultsMode: 'review', operationsPolicy: expect.objectContaining({ mode: 'multi_day', timezone: 'UTC', publication: 'manual' }) }) }) }), expect.anything(), 30000));
});

it('keeps invalidated calendar drafts editable and blocks publication until repaired', async () => {
  event = fixtureChampionship('draft');
  event.config = { ...event.config!, delivery: 'online', online: { ...createDefaultOnlineChampionshipSettings(8), topicKey: 'final_bank' } };
  event.online = { tournamentId: null, tournamentStatus: null, status: 'waiting_for_season', entrants: 0, minimumEntrants: 2, reason: null, calendar: null, calendarError: 'Round window too short; allow at least 114 minutes' };
  open(); await screen.findByText(/Schedule needs updating/);
  expect((screen.getByRole('button', { name: 'Review and publish event' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Round window · minutes'), { target: { value: '150' } });
  fireEvent.change(screen.getByLabelText('Event setup reason'), { target: { value: 'Extend round windows for current pacing' } });
  expect((screen.getByRole('button', { name: 'Save event draft' }) as HTMLButtonElement).disabled).toBe(false);
});

it('reviews a corrected source with the exact revision shown before publishing frozen final results', async () => {
  event = fixtureChampionship('check_in'); event.cutoff!.sourceChanged = true;
  event.config = { ...event.config!, delivery: 'online', online: createDefaultOnlineChampionshipSettings(8) };
  event.online = { tournamentId: 'completed-final', status: 'attention', tournamentStatus: 'completed', entrants: 8, minimumEntrants: 2, reason: 'source_changed' };
  event.sourceReview = { currentOutcomeRevision: 4, canPublishFrozenResults: true };
  open(); fireEvent.click(await screen.findByRole('button', { name: 'Review correction and publish final' }));
  expect(screen.getByRole('dialog').textContent).toContain('Corrected standings reviewed: revision 4');
  fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value: 'Reviewed correction and approved original qualification' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Review correction and publish final' }).at(-1)!);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_operate_season_championship_v1', expect.objectContaining({ operation: 'publish_frozen_results', expectedSourceRevision: 4, expectedRevision: event.revision }), expect.anything(), 30000));
});
it('requires review permission for publishing a completed final after source correction', async () => {
  event = fixtureChampionship('check_in'); event.cutoff!.sourceChanged = true;
  event.sourceReview = { currentOutcomeRevision: 2, canPublishFrozenResults: true };
  can.mockImplementation(capability => capability !== 'seasons.review'); open();
  expect((await screen.findByRole('button', { name: 'Review correction and publish final' }) as HTMLButtonElement).disabled).toBe(true);
});
