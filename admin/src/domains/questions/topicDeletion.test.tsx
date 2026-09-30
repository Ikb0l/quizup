import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DeleteTopicQuestions } from './DeleteTopicQuestions';

const api = vi.hoisted(() => ({ previewTopicDeletion: vi.fn(), deleteTopicQuestions: vi.fn() }));
vi.mock('./topicDeletionApi', () => api);
vi.mock('../../lib/toast', () => ({ toastSuccess: vi.fn() }));
const topics = [{ id: 'parent', name: 'Science', categoryKey: 'science' }, { id: 'child', name: 'Physics', categoryKey: 'physics', parentId: 'parent' }];
const preview = { category: 'science', name: 'Science', includeSubtopics: false, revision: 'a'.repeat(32), activeCount: 2501,
  inactiveCount: 18, topics: [{ category: 'science', name: 'Science', activeCount: 2501 }] };
function setup(initialCategory = 'science') {
  const onClose = vi.fn(), onDeleted = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><DeleteTopicQuestions categories={topics} initialCategory={initialCategory} onClose={onClose} onDeleted={onDeleted} /></QueryClientProvider>);
  return { onClose, onDeleted };
}
beforeEach(() => {
  Object.values(api).forEach(fn => fn.mockReset());
  api.previewTopicDeletion.mockResolvedValue(preview);
  api.deleteTopicQuestions.mockResolvedValue({ deletedCount: 2501, topics: preview.topics });
});
it('requires a specific topic and explicit typed confirmation for every page', async () => {
  const hooks = setup('all');
  expect(api.previewTopicDeletion).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Topic'), { target: { value: 'science' } });
  const remove = await screen.findByRole('button', { name: 'Delete all 2,501 questions' });
  expect((remove as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Type “Science” to confirm'), { target: { value: 'Science' } });
  fireEvent.click(remove);
  await waitFor(() => expect(hooks.onDeleted).toHaveBeenCalledTimes(1));
  expect(api.deleteTopicQuestions.mock.calls[0].slice(0, 2)).toEqual([preview, 'Science']);
});
it('changing subtopic scope clears confirmation and loads the new count', async () => {
  setup();
  fireEvent.change(await screen.findByLabelText('Type “Science” to confirm'), { target: { value: 'Science' } });
  api.previewTopicDeletion.mockResolvedValue({ ...preview, includeSubtopics: true, activeCount: 3000 });
  fireEvent.click(screen.getByLabelText('Include all subtopics'));
  const remove = await screen.findByRole('button', { name: 'Delete all 3,000 questions' });
  expect((remove as HTMLButtonElement).disabled).toBe(true);
  expect(api.previewTopicDeletion).toHaveBeenLastCalledWith('science', true);
});
it('retries a lost response with the same operation identity and requires renewed confirmation after refresh', async () => {
  api.deleteTopicQuestions.mockRejectedValue(new Error('Response lost'));
  setup();
  fireEvent.change(await screen.findByLabelText('Type “Science” to confirm'), { target: { value: 'Science' } });
  const button = screen.getByRole('button', { name: 'Delete all 2,501 questions' });
  fireEvent.click(button); await screen.findByRole('alert');
  fireEvent.click(button);
  await waitFor(() => expect(api.deleteTopicQuestions).toHaveBeenCalledTimes(2));
  expect(api.deleteTopicQuestions.mock.calls[0]).toEqual(api.deleteTopicQuestions.mock.calls[1]);
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh review' }));
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(true));
});
it('prevents closing or double submission while deletion is pending', async () => {
  let resolve!: (value: unknown) => void;
  api.deleteTopicQuestions.mockImplementation(() => new Promise(done => { resolve = done; }));
  const hooks = setup();
  fireEvent.change(await screen.findByLabelText('Type “Science” to confirm'), { target: { value: 'Science' } });
  fireEvent.click(screen.getByRole('button', { name: 'Delete all 2,501 questions' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(hooks.onClose).not.toHaveBeenCalled();
  expect(api.deleteTopicQuestions).toHaveBeenCalledTimes(1);
  resolve({ deletedCount: 2501 });
  await waitFor(() => expect(hooks.onClose).toHaveBeenCalledTimes(1));
});
it('does not enable deletion for an empty topic or a failed preview', async () => {
  api.previewTopicDeletion.mockResolvedValue({ ...preview, activeCount: 0 });
  setup();
  const button = await screen.findByRole('button', { name: 'Delete all 0 questions' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  api.previewTopicDeletion.mockRejectedValue(new Error('Unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh review' }));
  await screen.findByRole('alert');
  expect((button as HTMLButtonElement).disabled).toBe(true);
});
