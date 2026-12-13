const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { rpcGetNotifications } = require('../../build/features/notifications.js');

test('the inbox normalizes existing online final system notices without redirecting ready players away from the tournament', () => {
  const seasonId = randomUUID(), championshipId = randomUUID(), tournamentId = randomUUID();
  const rows = ['reminder','ready','results','cancelled'].map(event => {
    const prefix = 'championship.' + (event === 'reminder' ? '' : 'online.') + event + 'Notification';
    const data = { seasonId, championshipId, titleKey: prefix + 'Title', bodyKey: prefix + 'Body' };
    if (event === 'reminder') data.type = 'season_championship_reminder';
    if (event === 'ready' || event === 'results') data.tournamentId = tournamentId;
    return { id: randomUUID(), type: 'system', data: JSON.stringify(data),
      action_url: event === 'ready' ? '/tournaments/' + tournamentId : '/season/' + seasonId };
  });
  const nk = { sqlQuery: sql => sql.includes('COUNT(*)') ? [{ count: 4 }] : rows };
  const result = JSON.parse(rpcGetNotifications({userId: randomUUID()}, {}, nk, '{}'));
  assert.deepEqual(result.notifications.map(n => n.type), [
    'season_championship_reminder', 'season_championship_ready', 'season_championship_results', 'season_championship_cancelled',
  ]);
  for (const n of result.notifications) {
    assert.equal(n.actionUrl, n.type === 'season_championship_ready' ? '/tournaments/' + tournamentId : '/season/' + seasonId + '?tab=championship');
  }
});
