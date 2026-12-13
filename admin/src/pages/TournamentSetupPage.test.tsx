import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { TournamentSetup } from './TournamentSetupPage';
import { tournamentDetailSchema } from '../domains/tournaments/contracts';

const { update, fetchDetail, rpc } = vi.hoisted(() => ({ update: vi.fn(), fetchDetail: vi.fn(), rpc: vi.fn() }));
vi.mock('../domains/tournaments/api', () => ({ updateTournament: update, createTournament: vi.fn(), fetchTournamentDetail: fetchDetail }));
vi.mock('../hooks/useCategories', () => ({ useCategories: () => ({ categories: [] }) }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ can: () => true }) }));
vi.mock('../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc } }));
const tournament = tournamentDetailSchema.parse({ tournament: {
  id: 'event', revision: 7, name: 'Paused event', description: 'Original description', format: 'single_elimination',
  bracketSize: 8, minMmr: 0, maxMmr: 10000, questionCount: 7, participantCount: 2,
  registrationStart: '2026-01-01T10:00:00Z', registrationEnd: '2026-01-01T11:00:00Z', tournamentStart: '2026-01-01T12:00:00Z', status: 'paused',
}, participants: [], matches: [], isRegistered: false, userParticipant: null }).tournament;
beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); update.mockResolvedValue({ success: true }); });
function open(event = tournament, onClose?: () => void) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><MemoryRouter><TournamentSetup tournament={event} onClose={onClose}/></MemoryRouter></QueryClientProvider>);
}
it('embedded paused editor keeps its review step and accessible close control', () => {
  const onClose = vi.fn();
  open(tournament, onClose);
  expect(document.querySelector('.tournament-setup--dialog')).toBeTruthy();
  const body = document.querySelector('.tournament-setup__scroll') as HTMLDivElement;
  body.scrollTop = 100;
  fireEvent.click(screen.getByRole('button', { name: '2. Review' }));
  expect(body.scrollTop).toBe(0);
  expect(screen.getByText('Review Paused event')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close editor' }));
  expect(onClose).toHaveBeenCalledOnce();
});
it('paused events send only editable fields and the expected revision', async () => {
  open(); fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Renamed event' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' })); fireEvent.click(screen.getByRole('button', { name: 'Save tournament' }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0][0]).toEqual({ tournamentId: 'event', expectedRevision: 7, name: 'Renamed event', description: 'Original description', allowSpectators: true });
  expect(rpc).not.toHaveBeenCalled();
});
it('stale edits require explicit field choices before rebasing onto the latest revision', async () => {
  update.mockRejectedValueOnce(new Error('EDIT_CONFLICT: Event changed'));
  fetchDetail.mockResolvedValue({ tournament: { ...tournament, revision: 8, description: 'Other editor description' } });
  open(); fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'My edited name' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' })); fireEvent.click(screen.getByRole('button', { name: 'Save tournament' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Compare latest event' }));
  const apply = await screen.findByRole('button', { name: 'Apply reviewed choices' }); expect((apply as HTMLButtonElement).disabled).toBe(true);
  const mine = screen.getAllByRole('radio').find(input => input.getAttribute('name') === 'merge-name')!;
  const latestDescription = screen.getAllByRole('radio').filter(input => input.getAttribute('name') === 'merge-description')[1];
  fireEvent.click(mine); fireEvent.click(latestDescription); fireEvent.click(apply);
  fireEvent.click(screen.getByRole('button', { name: 'Continue' })); fireEvent.click(screen.getByRole('button', { name: 'Save tournament' }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  expect(update.mock.calls[1][0]).toMatchObject({ expectedRevision: 8, name: 'My edited name', description: 'Other editor description' });
});
it('removes a discarded draft and restores a real unsaved draft on reopen', async () => {
  const first = open();
  const name = screen.getByLabelText('Name');
  fireEvent.change(name, { target: { value: 'Temporary name' } });
  await waitFor(() => expect(sessionStorage.length).toBe(1));
  fireEvent.change(name, { target: { value: 'Paused event' } });
  await waitFor(() => expect(sessionStorage.length).toBe(0));
  first.unmount();

  const second = open();
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Paused event');
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Actual unsaved name' } });
  await waitFor(() => expect(sessionStorage.length).toBe(1));
  second.unmount();

  open();
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Actual unsaved name');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save tournament' }));
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(sessionStorage.length).toBe(0);
});
it('preserves existing coin and badge rewards while editing rating rewards', async () => {
  rpc.mockResolvedValue({ ready: true, available: 30, required: 7, errors: [], topics: [] });
  const event = { ...tournament, status: 'upcoming', rewards: { '1st': { mmr_bonus: 100, coins: 25, badge: 'champion' } } };
  open(event);
  for (let step = 0; step < 4; step += 1) fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByText('Existing reward: 25 coins · badge champion')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/1st.*MMR/), { target: { value: '150' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(screen.getByText('1st: +150 MMR · 25 coins · badge champion')).toBeTruthy();
  const save = screen.getByRole('button', { name: 'Save tournament' });
  await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(save);
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
  expect(update.mock.calls[0][0].rewards['1st']).toEqual({ mmr_bonus: 150, coins: 25, badge: 'champion' });
});

it('renaming an event with accepted entrants preserves its empty published qualification rules', async () => {
  rpc.mockResolvedValue({ready:true,available:30,required:7,errors:[],topics:[]});
  open({...tournament,status:'registration',qualificationRules:{}});
  fireEvent.change(screen.getByLabelText('Name'),{target:{value:'Updated name'}});
  fireEvent.click(screen.getByRole('button',{name:'6. Review'}));
  const save=screen.getByRole('button',{name:'Save tournament'});
  await waitFor(()=>expect((save as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(save);
  await waitFor(()=>expect(update).toHaveBeenCalledOnce());
  expect(update.mock.calls[0][0].qualificationRules).toEqual({});
});
it('blocks a top-N schedule whose check-in closes before registration opens',async()=>{
  rpc.mockResolvedValue({ready:true,available:30,required:7,errors:[],topics:[]});
  open({...tournament,status:'upcoming',eligibilityMode:'top_n',qualificationRules:{cutoffAt:'2026-01-01T08:00:00Z',checkInDeadline:'2026-01-01T09:00:00Z'}});
  fireEvent.click(screen.getByRole('button',{name:'6. Review'}));
  expect(await screen.findByText(/Check-in must close after registration opens/)).toBeTruthy();
  expect((screen.getByRole('button',{name:'Save tournament'}) as HTMLButtonElement).disabled).toBe(true);
  expect(update).not.toHaveBeenCalled();
});

it('copied settings retain answer timing while requiring fresh registration dates', () => {
  rpc.mockResolvedValue({});
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}><MemoryRouter initialEntries={[{pathname:'/tournaments/new',state:{tournamentTemplate:{name:'Copied cup',timePerQuestionMs:12000,registrationStart:'2026-01-01T10:00:00Z',registrationEnd:'2026-01-01T11:00:00Z',tournamentStart:'2026-01-01T12:00:00Z'}}}]}><TournamentSetup /></MemoryRouter></QueryClientProvider>);
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Copied cup');
  fireEvent.click(screen.getByRole('button',{name:'2. Schedule'}));
  const dates=document.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]');
  expect(dates.length).toBe(3);expect([...dates].every(input=>input.value==='')).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'4. Questions'}));
  expect((screen.getByLabelText('Answer time (seconds)') as HTMLInputElement).value).toBe('12');
});

it('clears a private custom pool when switching to a casual event and fixes its entry and rating rules', async () => {
  rpc.mockResolvedValue({ready:true,available:20,required:7,topics:[],errors:[]});
  open({...tournament,status:'upcoming',bankPolicy:'private',category:'old_bank',questionPoolIds:['old-question']});
  fireEvent.click(screen.getByRole('button',{name:'4. Questions'}));
  expect(screen.getByText('1 selected')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Question source'),{target:{value:'ordinary'}});
  expect(screen.getByText('0 selected')).toBeTruthy();
  expect((screen.getByLabelText('Topic') as HTMLSelectElement).value).toBe('');
  fireEvent.click(screen.getByRole('button',{name:'3. Format'}));
  expect((screen.getByLabelText('Who qualifies') as HTMLSelectElement).value).toBe('open');
  expect((screen.getByLabelText('Match rating') as HTMLSelectElement).value).toBe('unrated');
  expect((screen.getByLabelText('Match rating') as HTMLSelectElement).disabled).toBe(true);
});

it('keeps the saved bracket capacity, bounds Top N and saves the enforced seeding order', async () => {
  rpc.mockResolvedValue({ ready: true, available: 30, required: 7, errors: [], topics: [] });
  open({ ...tournament, status: 'upcoming', bracketSize: 16, seedingMode: 'manual', qualificationRules: {
    cutoffAt: '2026-01-01T09:00:00Z', checkInDeadline: '2026-01-01T10:30:00Z',
  } });
  fireEvent.click(screen.getByRole('button', { name: '2. Schedule' }));
  expect(screen.getByText('Count this tournament toward event achievements')).toBeTruthy();
  expect(screen.getByText(/Eligible matches can earn XP either way/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '3. Format' }));
  fireEvent.change(screen.getByLabelText('Who qualifies'), { target: { value: 'top_n' } });
  expect((screen.getByLabelText('Bracket size') as HTMLSelectElement).value).toBe('16');
  expect((screen.getByLabelText('Qualified players') as HTMLInputElement).value).toBe('16');
  expect((screen.getByLabelText('Seeding') as HTMLSelectElement).disabled).toBe(true);
  expect(screen.queryByLabelText('Competition season')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '6. Review' }));
  const save = screen.getByRole('button', { name: 'Save tournament' });
  await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(save);
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  expect(update.mock.calls[0][0]).toMatchObject({
    bracketSize: 16, seedingMode: 'mmr', qualificationRules: { seasonId: 'legacy-v1', topN: 16 },
  });
});

it('requires an explicit change from an unsupported standalone qualification source', async () => {
  rpc.mockResolvedValue({ ready: true, available: 30, required: 7, errors: [], topics: [] });
  open({ ...tournament, status: 'upcoming', eligibilityMode: 'top_n', qualificationRules: {
    topN: 8, seasonId: 'unavailable-2026', cutoffAt: '2026-01-01T09:00:00Z', checkInDeadline: '2026-01-01T10:30:00Z',
  } });
  fireEvent.click(screen.getByRole('button', { name: '6. Review' }));
  expect(screen.getByText(/replace the unsupported qualification source/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Save tournament' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '3. Format' }));
  expect(screen.getByText(/unavailable-2026/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Use current ranked records' }));
  expect(screen.queryByText(/unavailable-2026/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '6. Review' }));
  const save = screen.getByRole('button', { name: 'Save tournament' });
  await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(save);
  await waitFor(() => expect(update).toHaveBeenCalledOnce());
  expect(update.mock.calls[0][0].qualificationRules.seasonId).toBe('legacy-v1');
});
