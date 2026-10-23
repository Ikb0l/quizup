// Give an intended test administrator the same SQL proof written by a
// verified sign-in. Roles and revocation still go through production guards.
function withVerifiedAdmin(nk, userId, telegramId) {
  const query = nk.sqlQuery?.bind(nk) || (() => []);
  nk.sqlQuery = (sql, params) => {
    if (sql.includes('FROM verified_auth_identities') && params[0] === userId) {
      return [{ provider: 'telegram', custom_id: 'telegram_' + telegramId, telegram_id: telegramId }];
    }
    return query(sql, params);
  };
  return nk;
}
module.exports = { withVerifiedAdmin };
