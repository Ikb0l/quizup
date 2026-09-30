import { expect, it } from 'vitest';
import { matchDetailResponseSchema, matchQuestionSchema } from './contracts';

it('preserves unanswered null values instead of coercing them to answer zero', () => {
  const question = matchQuestionSchema.parse({ questionId: 'q', correctIndex: 0,
    player1Answer: null, player1TimeMs: null, player2Answer: '0', player2TimeMs: '1234' });
  expect(question.player1Answer).toBeNull();
  expect(question.player1TimeMs).toBeNull();
  expect(question.player2Answer).toBe(0);
  expect(question.player2TimeMs).toBe(1234);
});

it('defaults absent answer data to null', () => {
  expect(matchQuestionSchema.parse({ questionId: 'q' })).toMatchObject({
    player1Answer: null, player1TimeMs: null, player2Answer: null, player2TimeMs: null,
  });
});

it('requires the server to decode questions instead of accepting byte arrays as questions', () => {
  expect(matchDetailResponseSchema.safeParse({ match: { matchId: 'match', questionsData: [91, 93] } }).success).toBe(false);
});
