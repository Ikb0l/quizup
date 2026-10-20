import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import QuestionEditPage from './QuestionEditPage';
import { questionsExportResponseSchema } from '../domains/questions/contracts';

const { rpc, fitState } = vi.hoisted(() => ({ rpc: vi.fn(), fitState: { mode: 'pass' } }));
vi.mock('../hooks/useRBAC', () => ({useRBAC: () => ({can: () => true})}));
vi.mock('../domains/questions/PlayerQuestionPreview', async () => {
  const { useEffect } = await import('react');
  return { PlayerQuestionPreview: ({ question, onFit }: { question: object; onFit: (result: { token: string; issues: string[] }) => void }) => {
    const token = JSON.stringify(question);
    useEffect(() => {
      if (fitState.mode !== 'pending') onFit({ token, issues: fitState.mode === 'fail' ? ['Shorten answer 1 to fit its row.'] : [] });
    }, [token, onFit]);
    return null;
  } };
});
vi.mock('../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc } }));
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
let lastDraft: Record<string, unknown>;
function workspaceReply(payload: Record<string, unknown>) {
  if(payload.action==='save')lastDraft={id:payload.id,question_id:payload.questionId||null,base_revision:payload.baseRevision,revision:Number(payload.expectedRevision)+1,content:payload.content,published_revision:null,updated_at:'2026-09-19T00:00:00Z'};
  return {data:lastDraft};
}
beforeEach(() => {
  fitState.mode = 'pass';
  sessionStorage.clear();
  rpc.mockReset();
  rpc.mockImplementation(async (name: string, payload: Record<string, unknown>) => {
    if (name === 'admin_get_question') return { question };
    if (name === 'admin_question_workspace') return workspaceReply(payload);
    throw new Error(`Unexpected RPC: ${name}`);
  });
});
function loadTimedQuestion() {
  rpc.mockImplementation(async (name: string, payload: Record<string, unknown>) => {
    if (name === 'admin_get_question') return { question: { ...question, passageText: '' } };
    if (name === 'admin_question_workspace') return workspaceReply(payload);
    throw new Error(name);
  });
}
it('blocks an oversized timed question from publication while allowing its draft to be saved', async () => {
  fitState.mode = 'fail';
  loadTimedQuestion();
  openEditor();
  fireEvent.click(await screen.findByRole('button', { name: 'Publish changes' }));
  expect(await screen.findByText('Shorten answer 1 to fit its row.')).toBeTruthy();
  expect(rpc.mock.calls.some(([name, payload]) => name === 'admin_question_workspace' && payload.action === 'publish')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_question_workspace', expect.objectContaining({ action: 'save' })));
});
it('requires the current question to pass preview and rejects a stale fit result after an edit', async () => {
  loadTimedQuestion();
  openEditor();
  await screen.findByRole('button', { name: 'Publish changes' });
  fitState.mode = 'pending';
  fireEvent.change(screen.getByRole('textbox', { name: 'Question text' }), { target: { value: 'A different question?' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  expect(await screen.findByText('Wait for the player preview to check the question.')).toBeTruthy();
  expect(rpc.mock.calls.some(([name, payload]) => name === 'admin_question_workspace' && payload.action === 'publish')).toBe(false);
});
it('publishes a timed question after the current preview fits', async () => {
  loadTimedQuestion();
  openEditor();
  fireEvent.click(await screen.findByRole('button', { name: 'Publish changes' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_question_workspace', expect.objectContaining({ action: 'publish' })));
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
  fireEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_question_workspace', expect.objectContaining({ action: 'save',
    questionId: 'q1', content: expect.objectContaining({ passageText: passage }),
  })));
});
it('allows an editor to replace or explicitly clear the passage', async () => {
  openEditor();
  const field = await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Reading passage' });
  fireEvent.change(field, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_question_workspace', expect.objectContaining({ action: 'save',
    content: expect.objectContaining({ passageText: '' }),
  })));
});
it('the export contract retains passage text for reimport', () => {
  const result = questionsExportResponseSchema.parse({ questions: [question], total: 1 });
  expect(result.questions[0].passageText).toBe(passage);
});

const image = { id: '11111111-1111-4111-8111-111111111111', width: 800, height: 500, alt: 'A stone arch' };
it('loads an image question and explicitly removes its image without losing text', async () => {
  rpc.mockImplementation(async (name: string, payload: Record<string, unknown>) => {
    if (name === 'admin_get_question') return { question: { ...question, image } };
    if (name === 'question_image') return { dataUrl: 'data:image/jpeg;base64,AAAA' };
    if (name === 'admin_question_workspace') return workspaceReply(payload);
    throw new Error(name);
  });
  openEditor();
  expect((await screen.findByLabelText<HTMLInputElement>('Image description')).value).toBe(image.alt);
  fireEvent.click(screen.getByRole('button', { name: 'Remove image' }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish changes' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('admin_question_workspace', expect.objectContaining({ action: 'save', content: expect.objectContaining({ image: null, questionText: question.questionText }) })));
});
it('portable question exports retain image bytes and accessibility text', () => {
  const result = questionsExportResponseSchema.parse({ questions: [{ ...question, image: { ...image, dataUrl: 'data:image/jpeg;base64,AAAA' } }], total: 1 });
  expect(result.questions[0].image).toEqual({ ...image, essential: false, dataUrl: 'data:image/jpeg;base64,AAAA' });
});
