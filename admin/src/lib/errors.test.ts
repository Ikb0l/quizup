import { expect, it } from 'vitest';
import { getErrorMessage } from './errors';

it('turns the final calendar database error into an actionable message', () => {
  const message = getErrorMessage(new Error('GoError: failed to exec db query: ERROR: Championship end must cover every scheduled round; extend it or leave it open (SQLSTATE P0001) at github.com/heroiclabs/nakama/v3/server.sqlQuery (native)'));
  expect(message).toBe('The final ends before all scheduled rounds finish. Extend its end time or leave it empty to follow the tournament schedule.');
  expect(getErrorMessage(new Error('Network response lost'))).toBe('Network response lost');
});
