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
it('shows operators how to resolve expired match evidence and season calendar conflicts', () => {
  expect(getErrorMessage(new Error('SEASON_EXPIRED_ADMISSION_WITHOUT_EVIDENCE'))).toContain('Exclude source');
  expect(getErrorMessage(new Error('SEASON_FINAL_SCHEDULE_CONFLICT'))).toContain('invitations');
  expect(getErrorMessage(new Error('SEASON_SERIES_SCHEDULE_CONFLICT'))).toContain('next monthly season');
});

it('keeps the exact required round length when translating a database error',()=>{
  expect(getErrorMessage(new Error('ERROR: Round window too short; allow at least 183 minutes for games, attendance and reserved replays (SQLSTATE P0001)'))).toContain('at least 183 minutes');
});

it('turns question, tournament and rating failures into steps the operator can take', () => {
  const cases = [
    ['DUPLICATE_QUESTION', 'already active'],
    ['Invalid correct index', 'Select the correct answer'],
    ['All options must be non-empty strings', 'empty choices'],
    ['questionCount exceeds allowed max for selected category (17)', 'at most 17 questions'],
    ['Need at least 2 admitted participants to start tournament.', 'Admit at least two players'],
    ['Resolve open cases and wait for appeals before publishing', 'appeal period'],
    ['ADMIN_TOPIC_MMR_BUSY: Wait for the player’s active match to finish', 'finish their game'],
    ['A ranked reset job is already running', 'Check its progress'],
    ['Default questions for vocabulary categories cannot exceed max vocabulary questions', 'vocabulary limit'],
    ['Game settings commit receipt unavailable', 'Reload them before saving again'],
  ];
  for (const [error, hint] of cases) {
    const message = getErrorMessage(new Error('GoError: ERROR: ' + error + ' (SQLSTATE P0001)'));
    expect(message).toContain(hint);
    expect(message).not.toMatch(/GoError|SQLSTATE|ERROR:/);
  }
});

it('protects operator-facing validation details and keeps ordinary guidance', () => {
  const fallback = 'Check the answer choices.';
  for (const diagnostic of ['Rejected. Bearer private', 'Details {"token":"private"}', 'Row 2: Error: failed',
    'Row 3: RPC submit returned empty response', 'Response <html>private</html>', 'DOMException: private']) {
    expect(operatorReason(diagnostic, fallback)).toBe(fallback);
  }
  expect(operatorReason('Choose at least two answers.', fallback)).toBe('Choose at least two answers.');
  expect(getErrorMessage(new Error('Upload failed'), fallback)).toBe(fallback);
  expect(getErrorMessage('COMMUNITY_RATE_LIMIT:14')).toBe('Try again in 14 seconds.');
  expect(getErrorMessage('Authentication required')).toContain('Sign in again');
  expect(getErrorMessage('Your admin access has been revoked')).toContain('Contact a super admin');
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
  expect(await adminSignInMessage(response(500, ''), 'token')).toMatch(/temporarily unavailable/);
  expect(await adminSignInMessage(response(429, JSON.stringify({ message: 'Invalid admin credentials' }), { 'Retry-After': '14' }), 'token')).toBe('Try again in 14 seconds.');
  expect(await adminSignInMessage(response(429, '', { 'Retry-After': '1' }), 'telegram')).toBe('Try again in 1 second.');
  expect(await adminSignInMessage(response(429, JSON.stringify({ message: 'Try again in 30 seconds.' })), 'token')).toBe('Try again in 30 seconds.');
  expect(getErrorMessage({ status: 429, message: 'Wait for 99999 seconds.' })).toMatch(/Wait a moment/);
});
