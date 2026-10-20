const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { checkRankedEligibility, assertRankedEligibility } = require(process.env.RANKED_ELIGIBILITY_BUILD_DIR
  ? path.join(process.env.RANKED_ELIGIBILITY_BUILD_DIR, 'ranked-eligibility.js')
  : '../../build/main/ranked-eligibility.js');

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
function fixture(response = ids.map(user_id => ({ user_id, eligible: true }))) {
  const calls = [], warnings = [];
  const logger = { warn: message => warnings.push(message) };
  const nk = { sqlQuery(sql, params) { calls.push({ sql, params }); return response; } };
  return { nk, logger, calls, warnings };
}

test('one parameterized authoritative read covers both participants regardless of row order', () => {
  const f = fixture([{ user_id: ids[1], eligible: true }, { user_id: ids[0], eligible: false }]);
  const result = checkRankedEligibility(f.nk, f.logger, ids);
  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'ranked_account_ineligible');
  assert.equal(result.retryable, false);
  assert.deepEqual(result.ineligibleUserIds, [ids[0]]);
  assert.deepEqual(f.calls, [{ sql: 'SELECT user_id, eligible FROM ranked_account_eligibility($1::uuid[])', params: [ids] }]);
  assert.equal(f.warnings.length, 0);
});

test('both eligible participants admit and no optional source can substitute for SQL', () => {
  const f = fixture();
  f.nk.accountsGetId = () => { throw Error('Untrusted cached account read'); };
  f.nk.storageRead = () => { throw Error('Untrusted cached storage read'); };
  assert.deepEqual(checkRankedEligibility(f.nk, f.logger, ids), {
    eligible: true, reason: null, retryable: false, message: '', ineligibleUserIds: [],
  });
  assert.doesNotThrow(() => assertRankedEligibility(f.nk, f.logger, ids));
});

test('supports Nakama rows and postgres boolean representations without truthiness coercion', () => {
  for (const affirmative of [true, 't', 'true']) {
    const f = fixture({ rows: [{ user_id: ids[0], eligible: affirmative }] });
    assert.equal(checkRankedEligibility(f.nk, f.logger, [ids[0]]).eligible, true);
  }
  for (const negative of [false, 'f', 'false']) {
    const f = fixture({ rows: [{ user_id: ids[0], eligible: negative }] });
    assert.equal(checkRankedEligibility(f.nk, f.logger, [ids[0]]).reason, 'ranked_account_ineligible');
  }
});

test('case-normalized IDs deduplicate without generating per-account SQL calls', () => {
  const id = 'abcdefab-abcd-4abc-8abc-abcdefabcdef';
  const f = fixture([{ user_id: id, eligible: true }]);
  assert.equal(checkRankedEligibility(f.nk, f.logger, [id.toUpperCase(), id]).eligible, true);
  assert.deepEqual(f.calls[0].params, [[id]]);
});

test('every participant is checked again at each boundary; no successful result is cached', () => {
  const f = fixture();
  assert.equal(checkRankedEligibility(f.nk, f.logger, ids).eligible, true);
  f.nk.sqlQuery = (sql, params) => {
    f.calls.push({ sql, params });
    return [{ user_id: ids[0], eligible: true }, { user_id: ids[1], eligible: false }];
  };
  const result = checkRankedEligibility(f.nk, f.logger, ids);
  assert.equal(result.eligible, false);
  assert.deepEqual(result.ineligibleUserIds, [ids[1]]);
  assert.equal(f.calls.length, 2);
});

test('missing, duplicate, unexpected, null or malformed source rows fail closed as retryable', () => {
  const valid = { user_id: ids[0], eligible: true };
  const invalidResponses = [
    null, undefined, {}, { rows: null }, [], [valid], [valid, valid],
    [valid, { user_id: '33333333-3333-4333-8333-333333333333', eligible: true }],
    [valid, { user_id: ids[1], eligible: null }],
    [valid, { user_id: ids[1], eligible: 1 }],
    [valid, { user_id: ids[1], eligible: 'yes' }], [valid, null],
    [valid, { eligible: true }], [valid, { user_id: ids[1], eligible: true }, valid],
  ];
  for (const response of invalidResponses) {
    const f = fixture();
    f.nk.sqlQuery = () => response;
    const result = checkRankedEligibility(f.nk, f.logger, ids);
    assert.equal(result.eligible, false);
    assert.equal(result.reason, 'ranked_eligibility_unavailable');
    assert.equal(result.retryable, true);
    assert.deepEqual(result.ineligibleUserIds, []);
    assert.equal(f.warnings.length, 1);
  }
});

test('explicit missing-account false row is denied, while missing response row is unavailable', () => {
  const f = fixture([{ user_id: ids[0], eligible: false }]);
  assert.equal(checkRankedEligibility(f.nk, f.logger, [ids[0]]).reason, 'ranked_account_ineligible');
  assert.equal(checkRankedEligibility(f.nk, f.logger, ids).reason, 'ranked_eligibility_unavailable');
});

test('database errors are retryable safe errors without private details or participant IDs', () => {
  const f = fixture();
  f.nk.sqlQuery = () => { throw Error('Private admin ban notes and credentials'); };
  const result = checkRankedEligibility(f.nk, f.logger, ids);
  assert.equal(result.reason, 'ranked_eligibility_unavailable');
  assert.equal(result.retryable, true);
  assert.deepEqual(result.ineligibleUserIds, []);
  assert.throws(() => assertRankedEligibility(f.nk, f.logger, ids), error => {
    assert.equal(error.code, 14);
    assert.equal(error.reason, 'ranked_eligibility_unavailable');
    assert.equal(error.retryable, true);
    assert.match(error.message, /^RANKED_ELIGIBILITY_UNAVAILABLE:/);
    assert.doesNotMatch(JSON.stringify(error), /Private|credentials|11111111|22222222/);
    return true;
  });
  assert.doesNotMatch(f.warnings.join(' '), /Private|credentials/);
});

test('denied assertions expose only safe admission details', () => {
  const f = fixture([{ user_id: ids[0], eligible: true }, { user_id: ids[1], eligible: false, private_notes: 'secret' }]);
  assert.throws(() => assertRankedEligibility(f.nk, f.logger, ids), error => {
    assert.equal(error.code, 7);
    assert.equal(error.reason, 'ranked_account_ineligible');
    assert.equal(error.retryable, false);
    assert.match(error.message, /^RANKED_ACCOUNT_INELIGIBLE:/);
    assert.doesNotMatch(JSON.stringify(error), /secret|22222222|ineligibleUserIds/);
    return true;
  });
});

test('invalid identity or batch input cannot reach SQL or admit a match', () => {
  const f = fixture();
  for (const input of [null, undefined, [], [''], ['missing'], [ids[0], null], [ids[0], ids[1], ids[0]], ["' OR true --"]]) {
    assert.equal(checkRankedEligibility(f.nk, f.logger, input).reason, 'ranked_account_ineligible');
  }
  assert.equal(f.calls.length, 0);
});
