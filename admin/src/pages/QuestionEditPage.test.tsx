import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import QuestionEditPage from './QuestionEditPage';
import { questionsExportResponseSchema } from '../domains/questions/contracts';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../lib/nakama', () => ({ default: { rpc } }));
vi.mock('../hooks/useCategories', () => ({ useCategories: () => ({
  categories: [{ id: 'reading', categoryKey: 'reading', name: 'Reading' }], isLoading: false,
}) }));
const passage = 'A. The observatory opened in 1997.\n\nB. Visitors arrive by bus.';
const question = {
  id: 'q1', category: 'reading', difficulty: 'easy', questionType: 'mcq',
  questionText: 'When did it open?', passageText: passage, options: ['1997', '2007'],
  correctIndex: 0, explanation: 'Paragraph A gives the opening year.', sourceReference: '',
  timesShown: 0, timesCorrect: 0, averageAnswerTimeMs: 0,
  createdAt: '2026-09-13T00:00:00Z', updatedAt: '2026-09-13T00:00:00Z', isActive: true,
};
beforeEach(() => {
  rpc.mockReset();
  rpc.mockImplementation(async (name: string) => {
    if (name === 'admin_get_question') return { question };
    if (name === 'admin_update_question') return { success: true };
    throw new Error(`Unexpected RPC: ${name}`);
  });
});
function openEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={['/questions/q1']}><Routes>
      <Route path="/questions/:id" element={<QuestionEditPage />} />
      <Route path="/questions" element={<p>Question list</p>} />
    </Routes></MemoryRouter>
  </QueryClientProvider>);
}
it('loads the full reading passage and preserves it when saving an existing question', async () => {
  openEditor();
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Reading passage' });
  expect(field.value).toBe(passage);
  fireEvent.click(screen.getByRole('button', { name: 'Update Question' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_update_question', expect.objectContaining({
    questionId: 'q1', updates: expect.objectContaining({ passageText: passage }),
  })));
});
it('allows an editor to replace or explicitly clear the passage', async () => {
  openEditor();
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Reading passage' });
  fireEvent.change(field, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Update Question' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_update_question', expect.objectContaining({
    updates: expect.objectContaining({ passageText: '' }),
  })));
});
it('the export contract retains passage text for reimport', () => {
  const result = questionsExportResponseSchema.parse({ questions: [question], total: 1 });
  expect(result.questions[0].passageText).toBe(passage);
});
