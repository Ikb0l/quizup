const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');
const i18next = require('i18next');

function load(file, imports = {}) {
  const source = fs.readFileSync(require.resolve(file), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(compiled.outputText, { exports, require: id => imports[id] });
  return exports;
}

const { playerErrorText, communityErrorText } = load('../src/lib/player-feedback.ts', {
  '../../../lib/uiFeedback': load('../../lib/uiFeedback.ts'),
});

for (const lng of ['en', 'uz']) {
  const locale = require('../src/lib/i18n/locales/' + lng + '.json');
  const i18n = i18next.createInstance();
  i18n.init({ lng, fallbackLng: false, initAsync: false, resources: { [lng]: { translation: locale } } });
  const feedback = (task, failure) => playerErrorText(i18n.t, failure, task);

  test(lng + ' identifies registration, check-in, appeal and challenge problems', () => {
    for (const [task, reason, key] of [
      ['enter', 'Tournament is not accepting registrations', 'entryClosed'],
      ['enter', 'Bronze (800) is too low for this tournament - need Silver (1000+).', 'ratingRange'],
      ['enter', 'New competition admissions are temporarily paused', 'entryPaused'],
      ['withdraw', 'Cannot withdraw after tournament has started', 'withdrawClosed'],
      ['invite', 'Accept your invitation before checking in', 'acceptFirst'],
      ['checkin', 'Day check-in is not open', 'checkinClosed'],
      ['availability', 'Invalid availability window', 'availabilityDates'],
      ['request', 'The published appeal window has closed', 'appealClosed'],
      ['request', 'Evidence must be HTTPS links', 'evidenceLinks'],
      ['challenge', 'You already have a pending challenge. Please wait for response or timeout.', 'challengePending'],
      ['challenge', 'User already has a pending challenge', 'challengeBusy'],
      ['challenge', 'Can only challenge friends', 'friendsOnly'],
      ['challenge', 'You are already in a match.', 'finishMatch'],
      ['challenge', 'User is currently in a match', 'playerBusy'],
      ['friends', 'No pending friend request from this user', 'requestExpired'],
      ['friends', 'Cannot send friend request to this user', 'playerUnavailable'],
    ]) {
      assert.equal(feedback(task, new Error('GoError: ' + reason + ' (SQLSTATE P0001)')), locale.feedback[key], reason);
    }
    assert.equal(feedback('tournament', 'Tournament not found'), locale.tournaments.errors.notFound);
  });

  test(lng + ' preserves safe recovery choices and never prints diagnostics', () => {
    assert.equal(communityErrorText(i18n.t, 'COMMUNITY_RATE_LIMIT:1'), locale.feedback.waitSeconds_one.replace('{{count}}', '1'));
    assert.equal(communityErrorText(i18n.t, 'COMMUNITY_RATE_LIMIT'), locale.feedback.rateLimited);
    assert.equal(communityErrorText(i18n.t, 'COMMUNITY_UNKNOWN', 'community.uploadFailed'), locale.community.uploadFailed);
    for (const task of ['payment', 'request', 'withdraw', 'invite', 'challenge', 'checkin', 'availability', 'enter']) {
      assert.equal(feedback(task, { status: 408 }), locale.feedback[task]);
      assert.equal(feedback(task, 'Socket not connected'), locale.feedback[task]);
    }
    assert.equal(feedback('load', 'Not authenticated'), locale.feedback.session);
    assert.equal(feedback('load', 'Socket not connected'), locale.feedback.connection);
    assert.equal(feedback('load', 'Internal Server Error'), locale.feedback.service);
    assert.equal(feedback('challenge', 'COOLDOWN:1'), locale.feedback.waitSeconds_one.replace('{{count}}', '1'));
    assert.equal(feedback('challenge', 'Please wait 15s before challenging again'), locale.feedback.waitSeconds_other.replace('{{count}}', '15'));
    assert.equal(feedback('challenge', 'COOLDOWN:99999'), locale.feedback.rateLimited);
    for (const raw of ['<html>private</html>', new Error('TypeError: private'), { token: 'private' }, 'GoError: private']) {
      assert.equal(feedback('load', raw), locale.feedback.load);
    }
  });
}
