import { expect, it } from 'vitest';
import { getErrorMessage } from './errors';

it('turns the final calendar database error into an actionable message', () => {
  const message = getErrorMessage(new Error('GoError: failed to exec db query: ERROR: Championship end must cover every scheduled round; extend it or leave it open (SQLSTATE P0001) at github.com/heroiclabs/nakama/v3/server.sqlQuery (native)'));
  expect(message).toBe('The final ends before all scheduled rounds finish. Extend its end time or leave it empty to follow the tournament schedule.');
  expect(getErrorMessage(new Error('Network response lost'))).toBe('Network response lost');
});

it('explains expired and changed season reviews without exposing a database error',()=>{
  expect(getErrorMessage(new Error('ERROR: SEASON_PREVIEW_EXPIRED (SQLSTATE P0001)'))).toContain('Choose Refresh review');
  expect(getErrorMessage(new Error('ERROR: SEASON_REVIEW_CHANGED'))).toContain('question bank changed after review');
  expect(getErrorMessage(new Error('ERROR: SEASON_REVISION_CONFLICT'))).toContain('Load latest setup');
  expect(getErrorMessage(new Error('ERROR: SEASON_PUBLICATION_BLOCKED: {"valid":false}'))).toContain('exact blockers and repair actions');
});
it('keeps the exact required round length when translating a database error',()=>{
  expect(getErrorMessage(new Error('ERROR: Round window too short; allow at least 183 minutes for games, attendance and reserved replays (SQLSTATE P0001)'))).toContain('at least 183 minutes');
});
