const test = require('node:test');
const assert = require('node:assert/strict');
const admin = require('../../build/main/admin.js');
const { withVerifiedAdmin } = require('../helpers/verified-admin');

test('dashboard statistics use one aggregate snapshot instead of seven round trips', () => {
  const aggregateQueries = [];
  const nk = withVerifiedAdmin({
    sqlQuery(sql) {
      if (sql.includes('SELECT id FROM user_bans')) return [];
      if (!sql.includes('total_users')) throw new Error('Unexpected dashboard query: ' + sql);
      aggregateQueries.push(sql);
      return [{
        total_users: '120',
        active_users_24h: '40',
        total_matches: '900',
        matches_today: '12',
        total_questions: '32000',
        active_categories: '19',
        banned_users: '2',
        new_users_today: '5',
      }];
    },
  }, 'admin-user', 42);

  const result = JSON.parse(admin.rpcAdminGetDashboardStats(
    { userId: 'admin-user', env: { ADMIN_TELEGRAM_IDS: '42' } }, { warn() {}, error() {} }, nk, '{}'
  ));

  assert.equal(aggregateQueries.length, 1);
  assert.match(aggregateQueries[0], /total_users/);
  assert.deepEqual(result, {
    totalUsers: 120,
    activeUsers24h: 40,
    totalMatches: 900,
    matchesToday: 12,
    totalQuestions: 32000,
    activeCategories: 19,
    bannedUsers: 2,
    newUsersToday: 5,
  });
});
