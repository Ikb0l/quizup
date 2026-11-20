import { expect, it } from 'vitest';
import { adminSignInMessage, getErrorMessage, OperatorFeedback, operatorReason } from './errors';

it('turns the final calendar database error into an actionable message', () => {
  const message = getErrorMessage(new Error('GoError: failed to exec db query: ERROR: Championship end must cover every scheduled round; extend it or leave it open (SQLSTATE P0001) at github.com/heroiclabs/nakama/v3/server.sqlQuery (native)'));
  expect(message).toBe('The final ends before all scheduled rounds finish. Extend its end time or leave it empty to follow the tournament schedule.');
  expect(getErrorMessage(new Error('Network response lost'))).toBe('Connection interrupted. Refresh to check the current status.');
});

it('explains expired and changed season reviews without exposing a database error',()=>{
  expect(getErrorMessage(new Error('ERROR: SEASON_PREVIEW_EXPIRED (SQLSTATE P0001)'))).toContain('Choose Refresh review');
  expect(getErrorMessage(new Error('ERROR: SEASON_REVIEW_CHANGED'))).toContain('question bank changed after review');
  expect(getErrorMessage(new Error('ERROR: SEASON_REVISION_CONFLICT'))).toContain('Load latest setup');
  expect(getErrorMessage(new Error('ERROR: SEASON_PUBLICATION_BLOCKED: {"valid":false}'))).toBe('Scheduling is blocked. Choose Refresh review to see the exact blockers.');
});
it('keeps the exact required round length when translating a database error',()=>{
  expect(getErrorMessage(new Error('ERROR: Round window too short; allow at least 183 minutes for games, attendance and reserved replays (SQLSTATE P0001)'))).toContain('at least 183 minutes');
});

it('uses the operation fallback for unfamiliar exceptions and response bodies', () => {
  const fallback = 'Couldn’t load the tournament.';
  for (const error of [new Error('GoError: database failed (SQLSTATE P0001)'), { token: 'example' },
    'TypeError: undefined', 'an unfamiliar unstructured message', '<html>Bad response</html>']) {
    expect(getErrorMessage(error, fallback)).toBe(fallback);
  }
  expect(operatorReason('GoError: backend failure', fallback)).toBe(fallback);
  expect(getErrorMessage(new OperatorFeedback('Choose a question type.'))).toBe('Choose a question type.');
  expect(operatorReason('Choose a question type.', fallback)).toBe('Choose a question type.');
});

it('distinguishes credentials, permission, service outages and retry delays during sign-in', async () => {
  const response = (status: number, body: string, headers?: HeadersInit) => new Response(body, { status, headers });
  expect(await adminSignInMessage(response(401, ''), 'token')).toBe('Check your Telegram ID and admin token.');
  expect(await adminSignInMessage(response(401, ''), 'telegram')).toMatch(/Reopen.*Telegram/);
  expect(await adminSignInMessage(response(403, ''), 'telegram')).toMatch(/admin access/);
  expect(await adminSignInMessage(response(503, '<html>upstream error</html>'), 'token')).toMatch(/temporarily unavailable/);
  expect(await adminSignInMessage(response(429, '', { 'Retry-After': '1' }), 'telegram')).toBe('Try again in 1 second.');
  expect(await adminSignInMessage(response(429, JSON.stringify({ message: 'Try again in 30 seconds.' })), 'token')).toBe('Try again in 30 seconds.');
  expect(getErrorMessage({ status: 429, message: 'Wait for 99999 seconds.' })).toMatch(/Wait a moment/);
});
