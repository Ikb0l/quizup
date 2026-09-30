import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SelectionReadiness } from './SelectionReadiness';
import { BankActivation } from './BankActivation';
import { inferMapping, mapImportRow } from './importParsing';

const api = vi.hoisted(() => ({ getSelectionReadiness: vi.fn(), saveSelectionPolicy: vi.fn(), getActivationPreview: vi.fn(), activateQuestionBank: vi.fn() }));
vi.mock('./selectionApi', () => api);
const policy = { version: 2, historyGames: 10, maxHistoryQuestions: 1000, difficultyWeights: [2,3,2], shortage: 'fresh_first', historyFailure: 'allow' };
function wrapper(children: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}
beforeEach(() => {
  Object.values(api).forEach(fn => fn.mockReset());
  api.getSelectionReadiness.mockResolvedValue({ policy, expectedPolicy: policy, topics: [{ category: 'science', name: 'Science', revision: '1',
    active: 2000, unique: 2000, invalid: 0, duplicates: 0, difficulty: [600,800,600], target: [4,7,4], regulation: 15,
    ready: true, overtimeReady: true, difficultyReady: true, freshCapacity: true, historyQuestions: 150 }],
    recent: { samples: 3, relaxed: 0, degraded: 0, shortages: 0, covered: 45 } });
  api.saveSelectionPolicy.mockResolvedValue({});
  api.getActivationPreview.mockResolvedValue({ ready: true, activated: false, restored: false, scopeChanged: false, revisions: { science: '9' },
    topics: [{ category: 'science', current: 1000, staged: 2000, invalid: 0, required: 15, ready: true }] });
});

it('loads readiness on expansion and saves settings against the reviewed value', async () => {
  wrapper(<SelectionReadiness category="science" canUpdate />);
  expect(api.getSelectionReadiness).not.toHaveBeenCalled();
  const details = screen.getByText('Question bank readiness and selection').closest('details')!;
  details.open = true; fireEvent(details, new Event('toggle'));
  expect(await screen.findByText('Science')).not.toBeNull();
  fireEvent.change(screen.getByLabelText('Recent games to consider'), { target: { value: '12' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save selection settings' }));
  await waitFor(() => expect(api.saveSelectionPolicy).toHaveBeenCalledWith({ ...policy, historyGames: 12 }, policy));
});

it('does not expose settings mutations to read-only administrators', async () => {
  wrapper(<SelectionReadiness canUpdate={false} />);
  const details = screen.getByText('Question bank readiness and selection').closest('details')!;
  details.open = true; fireEvent(details, new Event('toggle'));
  await screen.findByText('Science');
  expect(screen.queryByRole('button', { name: 'Save selection settings' })).toBeNull();
});

it('requires a bank review and retries an uncertain activation with the same operation identity', async () => {
  api.activateQuestionBank.mockRejectedValue(new Error('Response lost'));
  wrapper(<BankActivation id="collection" canUpdate />);
  const button = await screen.findByRole('button', { name: 'Activate replacement bank' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button);
  await screen.findByRole('alert');
  fireEvent.click(button);
  await waitFor(() => expect(api.activateQuestionBank).toHaveBeenCalledTimes(2));
  expect(api.activateQuestionBank.mock.calls[0]).toEqual(api.activateQuestionBank.mock.calls[1]);
  expect(api.activateQuestionBank.mock.calls[0].slice(0, 3)).toEqual(['collection', { science: '9' }, false]);
});

it('imports selection metadata from both JSON and spreadsheet column names', () => {
  const row = { question_text: 'Read this', options: ['A','B'], correct_index: 0, family_key: 'family', learning_objective: 'Understand', option_order: 'fixed' };
  expect(mapImportRow(row, inferMapping(row), 'science', 'zero')).toMatchObject({ familyKey: 'family', learningObjective: 'Understand', optionOrder: 'fixed' });
});

it('blocks activation when a staged question moved outside the reviewed import', async () => {
  api.getActivationPreview.mockResolvedValue({ ready: true, activated: false, restored: false, scopeChanged: true,
    revisions: { science: '9' }, topics: [{ category: 'science', current: 1000, staged: 20, invalid: 0, required: 15, ready: true }] });
  wrapper(<BankActivation id="moved-collection" canUpdate />);
  expect((await screen.findByRole('alert')).textContent).toContain('moved to another topic');
  fireEvent.click(screen.getByRole('checkbox'));
  const button = screen.getByRole('button', { name: 'Activate replacement bank' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button); expect(api.activateQuestionBank).not.toHaveBeenCalled();
});
