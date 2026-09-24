import { describe, expect, it } from 'vitest';
import { questionDetailResponseSchema, questionsListResponseSchema } from './contracts';

const question = {
  id: 'historic-question',
  category: 'grammar',
  difficulty: 'easy',
  questionText: 'Which answer is correct?',
  options: ['A', 'B', 'C', 'D'],
  correctIndex: 0,
  timesShown: 0,
  timesCorrect: 0,
  averageAnswerTimeMs: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  isActive: true,
};

describe('historical question RPC responses', () => {
  it('loads a list containing null and missing explanations as editable strings', () => {
    const response = questionsListResponseSchema.parse({
      items: [{ ...question, explanation: null }, { ...question, id: 'without-explanation' }],
      total: 2, page: 1, pageSize: 20, totalPages: 1,
    });
    expect(response.items.map(item => item.explanation)).toEqual(['', '']);
  });

  it('preserves an existing explanation on a question detail', () => {
    const response = questionDetailResponseSchema.parse({
      question: { ...question, explanation: 'Keep this explanation.' },
    });
    expect(response.question.explanation).toBe('Keep this explanation.');
  });

  it('rejects a malformed non-string explanation', () => {
    expect(() => questionDetailResponseSchema.parse({
      question: { ...question, explanation: 42 },
    })).toThrow();
  });
});
