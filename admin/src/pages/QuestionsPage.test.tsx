import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import QuestionsPage from './QuestionsPage';

const { role, rpc, confirmAction } = vi.hoisted(() => ({
  role: { isSuperAdmin: true }, rpc: vi.fn(), confirmAction: vi.fn(),
}));
vi.mock('../lib/rpc', () => ({ default: rpc }));
vi.mock('../lib/confirm', () => ({ confirmAction }));
vi.mock('../lib/toast', () => ({ toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock('../hooks/useCategories', () => ({ useCategories: () => ({
  categories: [{ id: 'math', categoryKey: 'math', name: 'Math' }], isLoading: false,
}) }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({
  ...role, can: (capability: string) => capability === 'questions.update', canPerform: () => true,
}) }));
vi.mock('../domains/questions/SelectionReadiness', () => ({ SelectionReadiness: () => null }));
vi.mock('../components/SavedViewsToolbar', () => ({ default: () => null }));

function page(id: string) {
  return { total: 40, totalPages: 2, items: [{
    id, questionText: 'Question ' + id, timesShown: 0, timesCorrect: 0, isActive: true,
    category: 'math', difficulty: 'easy', questionType: 'mcq', revision: 1,
  }] };
}
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemoryRouter><QuestionsPage /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  role.isSuperAdmin = true;
  rpc.mockReset().mockResolvedValue(page('first'));
  confirmAction.mockReset().mockResolvedValue(true);
});

it('never applies a previous page selection to a delayed page or a later topic query', async () => {
  let resolveSecond!: (value: ReturnType<typeof page>) => void;
  const second = new Promise(resolve => { resolveSecond = resolve; });
  rpc.mockImplementation(async (name, args) => {
    if (name === 'admin_bulk_delete_questions') return { success: true, deletedCount: 1 };
    if (args.category) return page('filtered');
    return args.offset ? second : page('first');
  });
  open();
  fireEvent.click(await screen.findByLabelText('Select question Question first'));
  expect(screen.getByText('Delete Selected (1)')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.queryByLabelText('Select all questions on this page')).toBeNull();
  expect(screen.queryByText(/Delete Selected/)).toBeNull();
  expect(screen.queryByText('Question first')).toBeNull();

  fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'math' } });
  fireEvent.click(await screen.findByLabelText('Select question Question filtered'));
  resolveSecond(page('second'));
  fireEvent.click(screen.getByText('Delete Selected (1)'));
  await waitFor(() => expect(rpc.mock.calls.find(([name]) => name === 'admin_bulk_delete_questions')?.[1])
    .toEqual({ questionIds: ['filtered'] }));
  expect(confirmAction).toHaveBeenCalledWith(expect.objectContaining({ message: 'Delete the selected question on page 1?' }));
  expect(screen.queryByText('Question second')).toBeNull();
});

it('allows editors to archive but reserves both deletion actions for super administrators', async () => {
  role.isSuperAdmin = false;
  open();
  fireEvent.click(await screen.findByLabelText('Select all questions on this page'));
  expect(screen.getByRole('button', { name: 'Archive selected' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
});

it('an open confirmation cannot delete rows after the administrator navigates away', async () => {
  let resolve!: (confirmed: boolean) => void;
  confirmAction.mockImplementation(() => new Promise<boolean>(done => { resolve = done; }));
  rpc.mockImplementation(async (_, args) => page(args.offset ? 'second' : 'first'));
  open();
  fireEvent.click(await screen.findByLabelText('Select question Question first'));
  fireEvent.click(screen.getByText('Delete Selected (1)'));
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByText('Question second');
  resolve(true);
  await confirmAction.mock.results[0].value;
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['admin_list_questions', 'admin_list_questions']);
  expect(screen.queryByText(/Delete Selected/)).toBeNull();
});
