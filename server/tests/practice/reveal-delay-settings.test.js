// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
const test = require('node:test');
const assert = require('node:assert/strict');
const { withVerifiedAdmin } = require('../helpers/verified-admin');
const { rpcGetGameSettings, rpcAdminUpdateGameSettings } = require('../../build/main/game-settings.js');
const { matchInit, matchLoop } = require('../../build/main/match-handlers.js');
const { CONFIG_CACHE_STORE, CATEGORIES_CACHE_STORE } = require('../../build/main/config.js');

const logger = { info() {}, warn() {}, error() {}, debug() {} };
const admin = { userId: 'admin1', env: { ADMIN_TELEGRAM_IDS: '1' } };
const classicPresets = { rankedPreset: 'classic', practicePreset: 'classic', tournamentPreset: 'classic', questionReadMs: 2000 };
const modeParams = {
  ranked: { category: 'grammar' },
  practice: { category: 'grammar', practice: 'true' },
  tournament: { category: 'grammar', isTournament: 'true', tournamentId: 't1' },
};

function createSettings(initialFlow) {
  CONFIG_CACHE_STORE.cache = {};
  CATEGORIES_CACHE_STORE.cache.value = null;
  CATEGORIES_CACHE_STORE.cache.expiresAt = 0;
  const config = new Map(initialFlow === undefined ? [] : [['flow_pacing_profiles', initialFlow]]);
  let revision = 0;
  const writes = [];
  const audits = [];
  const commitPayloads = [];
  const nk = {
    storageRead: () => [{ value: { telegramId: 1 } }],
    sqlQuery(sql, params = []) {
      if (sql.includes('ranked_account_eligibility')) return params[0].map(user_id => ({ user_id, eligible: true }));
      if (sql.includes('SELECT revision FROM game_settings_revision')) return [{ revision }];
      if (sql.includes('SELECT apply_game_settings_revision')) {
        commitPayloads.push(params[1]);
        if (Number(params[0]) !== revision) throw new Error(`GAME_SETTINGS_CONFLICT: current revision ${revision}`);
        for (const [key,value] of Object.entries(JSON.parse(params[1]))) { config.set(key,value); writes.push(key); }
        revision++;
        return [{ revision }];
      }
      if (sql.includes('FROM categories WHERE is_active = true')) {
        return [{ id: 'grammar-id', category_key: 'grammar', name: 'Grammar', category_type: 'standard', is_active: true }];
      }
      if (sql.includes('SELECT config_value FROM game_config WHERE config_key = $1')) {
        return config.has(params[0]) ? [{ config_value: config.get(params[0]) }] : [];
      }
      return [];
    },
    sqlExec(sql, params = []) {
      if (sql.includes('INSERT INTO game_config')) {
        const key = sql.match(/VALUES\s*\(\s*'([^']+)'/)[1];
        config.set(key, JSON.parse(params[0]));
        writes.push(key);
      } else if (sql.includes('INSERT INTO admin_audit_log')) {
        audits.push({ action: params[2], old: JSON.parse(params[5]), next: JSON.parse(params[6]) });
      }
      return { rowsAffected: 1 };
    },
  };
  withVerifiedAdmin(nk, 'admin1', 1);
  return {
    nk, config, writes, audits, commitPayloads,
    get: () => JSON.parse(rpcGetGameSettings(admin, logger, nk, '{}')),
    update: payload => JSON.parse(rpcAdminUpdateGameSettings(admin, logger, nk, JSON.stringify({ expectedConfigRevision: revision, ...payload }))),
  };
}

function withoutRevealDelay(profile) {
  const { revealDelayMs, ...rest } = profile;
  return rest;
}

test('an unavailable explicit topic is rejected instead of silently choosing another topic', () => {
  const settings = createSettings(classicPresets);
  assert.throws(
    () => matchInit({ matchId: 'removed-topic' }, logger, settings.nk, { category: 'removed' }),
    /Selected topic is no longer available/
  );
});

test('legacy settings retain each mode preset timing without an override', () => {
  const settings = createSettings();
  const result = settings.get();

  assert.equal(result.flowPacingProfiles.revealDelayMs, undefined);
  assert.equal(result.flowPacingResolved.ranked.revealDelayMs, 700);
  assert.equal(result.flowPacingResolved.practice.revealDelayMs, 120);
  assert.equal(result.flowPacingResolved.tournament.revealDelayMs, 5000);
  assert.deepEqual(settings.writes, []);
});

test('every saved pacing preset matches the countdown and reveal used in new games', () => {
  const settings = createSettings();
  const presets = {
    ranked: [['classic', 3, 5000], ['balanced', 2, 700], ['turbo', 1, 250]],
    practice: [['classic', 3, 5000], ['fast', 1, 320], ['turbo', 0, 120]],
    tournament: [['classic', 3, 5000], ['balanced', 2, 700], ['fast', 1, 320], ['turbo', 0, 120]],
  };
  for (const [mode, choices] of Object.entries(presets)) {
    for (const [preset, countdownSeconds, revealDelayMs] of choices) {
      settings.update({ flowPacingProfiles: { [mode + 'Preset']: preset, roundIntroMs: 800 } });
      const preview = settings.get().flowPacingResolved[mode];
      assert.equal(preview.countdownSeconds, countdownSeconds);
      assert.equal(preview.revealDelayMs, revealDelayMs);
      const matches = [modeParams[mode]];
      if (mode === 'ranked') matches.push({ category: 'grammar', bot: 'true' }, { category: 'grammar', isChallenge: 'true' });
      for (const params of matches) {
        const { state } = matchInit({ matchId: mode + '-' + preset }, logger, settings.nk, params);
        assert.equal(state.matchPacing.preset, preset);
        assert.equal(state.countdownSeconds, preview.countdownSeconds);
        assert.equal(state.revealDelayMs, preview.revealDelayMs);
        assert.equal(state.roundIntroMs, 800);
        assert.equal(state.questionReadMs, 2000);
      }
    }
  }
});

for (const [encoding, encode] of [
  ['object', value => value],
  ['JSON string', JSON.stringify],
  ['JSONB byte array', value => Array.from(Buffer.from(JSON.stringify(value)))],
]) {
  for (const revealDelayMs of [0, 1000, 10000]) {
    test(`${encoding} override ${revealDelayMs} changes only the resolved reveal delay in every mode`, () => {
      const baseline = createSettings(classicPresets).get().flowPacingResolved;
      const settings = createSettings(encode({ ...classicPresets, revealDelayMs }));

      const result = settings.get();

      assert.equal(result.flowPacingProfiles.revealDelayMs, revealDelayMs);
      for (const mode of Object.keys(modeParams)) {
        assert.equal(result.flowPacingResolved[mode].revealDelayMs, revealDelayMs, mode);
        assert.deepEqual(withoutRevealDelay(result.flowPacingResolved[mode]), withoutRevealDelay(baseline[mode]), mode);
      }
    });
  }
}

for (const revealDelayMs of [-1, 10001, 0.5, '1000', true, {}, []]) {
  test(`admin rejects invalid reveal delay ${JSON.stringify(revealDelayMs)} before any write`, () => {
    const settings = createSettings({ ...classicPresets, revealDelayMs: 1000 });

    assert.throws(
      () => settings.update({ flowPacingProfiles: { revealDelayMs } }),
      /Reveal delay must be a whole number from 0 to 10000 milliseconds or null/
    );
    assert.deepEqual(settings.writes, []);
    assert.deepEqual(settings.audits, []);
    assert.equal(settings.get().flowPacingProfiles.revealDelayMs, 1000);
  });
}

for (const revealDelayMs of [0, 1000, 10000]) {
  test(`admin persists and audits valid reveal delay ${revealDelayMs} without touching other settings`, () => {
    const settings = createSettings(classicPresets);
    const before = settings.get();

    assert.deepEqual(settings.update({ flowPacingProfiles: { revealDelayMs } }), { success: true, configRevision: 1 });
    const after = settings.get();

    assert.deepEqual(settings.config.get('flow_pacing_profiles'), { ...classicPresets, revealDelayMs });
    assert.deepEqual(settings.writes, ['flow_pacing_profiles']);
    assert.deepEqual(settings.audits.map(audit => ({
      action: audit.action, before: audit.old.flowPacingProfiles, after: audit.next.flowPacingProfiles,
    })), [{ action: 'game_settings_update', before: classicPresets, after: { ...classicPresets, revealDelayMs } }]);
    const omitFlow = ({ flowPacingProfiles, flowPacingResolved, configRevision, ...rest }) => rest;
    assert.deepEqual(omitFlow(after), omitFlow(before));
  });
}

for (const revealDelayMs of [0, 1000]) {
  test(`partial preset and unrelated updates preserve the existing ${revealDelayMs}ms override`, () => {
    const settings = createSettings({ ...classicPresets, revealDelayMs });

    settings.update({ flowPacingProfiles: { rankedPreset: 'balanced' } });
    settings.update({ flow_pacing_profiles: {} });
    settings.update({ timePerQuestion: 17 });

    assert.deepEqual(settings.get().flowPacingProfiles, { ...classicPresets, rankedPreset: 'balanced', revealDelayMs });
    assert.equal(settings.get().flowPacingResolved.ranked.revealDelayMs, revealDelayMs);
    assert.deepEqual(settings.writes, ['flow_pacing_profiles', 'flow_pacing_profiles', 'time_per_question_ms']);
  });
}

test('explicit null clears an override and restores each selected preset timing', () => {
  const presets = { rankedPreset: 'balanced', practicePreset: 'fast', tournamentPreset: 'classic' };
  const settings = createSettings({ ...presets, revealDelayMs: 1000 });

  settings.update({ flowPacingProfiles: { revealDelayMs: null } });
  const result = settings.get();

  assert.deepEqual(result.flowPacingProfiles, { ...presets, revealDelayMs: null, questionReadMs: 2000 });
  assert.equal(result.flowPacingResolved.ranked.revealDelayMs, 700);
  assert.equal(result.flowPacingResolved.practice.revealDelayMs, 320);
  assert.equal(result.flowPacingResolved.tournament.revealDelayMs, 5000);
  assert.equal(settings.audits[0].old.flowPacingProfiles.revealDelayMs, 1000);
  assert.equal(settings.audits[0].next.flowPacingProfiles.revealDelayMs, null);
});

test('identical settings retry keeps the same canonical commit payload after the first save', () => {
  const settings = createSettings(classicPresets);
  settings.config.set('question_counts', { max_vocabulary: 30, default_normal: 5, max_normal: 20, custom: true });
  const update = { questionsPerMatchNormal: 7, questionsPerMatchVocabulary: 8,
    maxQuestionsPerMatchNormal: 20, maxQuestionsPerMatchVocabulary: 30 };
  settings.update(update);
  assert.equal(settings.update({ ...update, expectedConfigRevision: 0 }).conflict, true);
  assert.equal(settings.commitPayloads[0], settings.commitPayloads[1]);
});

for (const mode of Object.keys(modeParams)) {
  test(`${mode} matchInit captures override without changing preparation or round cues`, () => {
    const settings = createSettings({ ...classicPresets, revealDelayMs: 1000 });

    const existing = matchInit({ matchId: 'existing' }, logger, settings.nk, modeParams[mode]).state;
    settings.update({ flowPacingProfiles: { revealDelayMs: 2500 } });
    const next = matchInit({ matchId: 'next' }, logger, settings.nk, modeParams[mode]).state;

    assert.equal(existing.revealDelayMs, 1000);
    assert.equal(existing.matchPacing.revealDelayMs, 1000);
    assert.equal(next.revealDelayMs, 2500);
    assert.equal(next.matchPacing.revealDelayMs, 2500);
    assert.equal(existing.countdownSeconds, 3);
    assert.equal(next.countdownSeconds, 3);
    assert.equal(existing.matchPacing.roundPulseEnabled, true);
    assert.equal(next.matchPacing.roundPulseEnabled, true);
    assert.equal(existing.matchPacing.roundPulseStartDelayMs, 300);
    assert.equal(existing.matchPacing.roundPulseCompleteDelayMs, 1200);
  });
}

function createMatchJourney(t, mode, revealDelayMs, effects = false, tickRate) {
  const origin = Date.now();
  let elapsed = 0;
  t.mock.method(Date, 'now', () => origin + elapsed);
  const settings = createSettings({ ...classicPresets, revealDelayMs });
  const state = matchInit({ matchId: 'timing-match' }, logger, settings.nk, modeParams[mode]).state;
  if (tickRate) state.tickRate = tickRate;
  state.questions = ['q1', 'q2'].map(id => ({
    id, questionText: id, options: ['A', 'B'], correctIndex: 1,
    explanation: 'Explanation', difficulty: 'medium', questionType: 'mcq',
  }));
  const player = id => ({
    oderId: id, username: id, score: 0, streak: 0, answers: [],
    connected: true, answeredCurrent: false, isBot: false,
  });
  const playerIds = { u1: '11111111-1111-4111-8111-111111111111', u2: '22222222-2222-4222-8222-222222222222' };
  state.players = Object.fromEntries(Object.values(playerIds).map(id => [id, player(id)]));
  state.questionSequenceClients = { s1: { userId: playerIds.u1, sessionId: 's1' }, s2: { userId: playerIds.u2, sessionId: 's2' } };
  state.playerSessions = { [playerIds.u1]: { s1: true }, [playerIds.u2]: { s2: true } };
  if (!effects) state.matchPacing.feedback = { ...state.matchPacing.feedback, intensity: 'off' };
  state.phase = 'countdown';
  const messages = [];
  const dispatcher = { broadcastMessage: (code, data) => messages.push({ code, data: JSON.parse(data) }) };
  function tick(index, answers = []) {
    elapsed = index * 1000 / state.tickRate;
    return matchLoop({}, logger, settings.nk, dispatcher, index, state, answers);
  }
  return {
    state, messages, settings, tick,
    atMs: (ms, answers = []) => tick(Math.ceil(ms * state.tickRate / 1000), answers),
    answer: userId => ({
      opCode: 10, sender: { userId: playerIds[userId] || userId }, data: JSON.stringify({ answerIndex: 1, questionNumber: 1, questionId: 'q1' }),
    }),
  };
}

for (const tickRate of [5, 10]) for (const mode of ['ranked', 'tournament']) {
  test(`${mode} at ${tickRate} Hz keeps configured reveal delay separate from preparation when effects are disabled`, t => {
    const journey = createMatchJourney(t, mode, 1000, false, tickRate);
    journey.tick(3 * tickRate - 1); assert.equal(journey.state.phase, 'countdown');
    journey.atMs(3000); assert.equal(journey.state.phase, 'round_intro');
    journey.atMs(4200); assert.equal(journey.state.phase, 'question');
    journey.atMs(6200);
    journey.atMs(6800, [journey.answer('u1')]);
    assert.equal(journey.state.phase, 'question', 'One answer must not advance a two-player round');
    journey.atMs(7000, [journey.answer('u2')]); assert.equal(journey.state.phase, 'reveal');
    journey.tick(8 * tickRate - 1); assert.equal(journey.state.phase, 'reveal');
    journey.atMs(8000); assert.equal(journey.state.phase, 'round_intro');
    assert.equal(journey.state.currentQuestionIndex, 1);
    journey.atMs(9200); assert.equal(journey.state.phase, 'question');
    assert.equal(journey.state.questionShownTick * 1000 / tickRate, 9200);
    assert.equal(journey.state.questionStartTick * 1000 / tickRate, 11200);
    assert.equal(journey.messages.filter(message => message.code === 21).length, 1);
    assert.equal(journey.messages.filter(message => message.code === 23).length, 2);
    assert.equal(journey.messages.filter(message => message.code === 20).length, 3);
  });
}

for (const tickRate of [5, 10]) test(`at ${tickRate} Hz a zero reveal override with effects disabled proceeds without falling back to five seconds`, t => {
  const journey = createMatchJourney(t, 'ranked', 0, false, tickRate);
  journey.atMs(3000); journey.atMs(4200); journey.atMs(6200);
  journey.atMs(6800, [journey.answer('u1'), journey.answer('u2')]);
  assert.equal(journey.state.phase, 'reveal');
  journey.tick(Math.ceil(6.8 * tickRate) + 1);
  assert.equal(journey.state.phase, 'round_intro');
  assert.equal(journey.state.currentQuestionIndex, 1);
  assert.equal(journey.state.revealDelayMs, 0);
});

for (const field of ['questionReadMs', 'roundIntroMs']) {
  test(`admin validates and audits ${field} while preserving the other pacing values`, () => {
    const settings = createSettings({ ...classicPresets, questionReadMs: 2000, roundIntroMs: 1200 });
    for (const value of [-1, 10001, 0.5, '1000', true]) {
      assert.throws(() => settings.update({ flowPacingProfiles: { [field]: value } }), /whole number/);
    }
    assert.equal(settings.writes.length, 0);
    settings.update({ flowPacingProfiles: { [field]: 0 } });
    assert.equal(settings.get().flowPacingResolved.ranked[field], field === 'questionReadMs' ? 2000 : 0);
    assert.equal(settings.audits.length, 1);
    settings.update({ flowPacingProfiles: { [field]: null } });
    assert.equal(settings.get().flowPacingResolved.ranked[field], field === 'questionReadMs' ? 2000 : 1200);
  });
}

test('feedback settings validate, audit, round-trip and reject stale revisions atomically', () => {
  const settings = createSettings(classicPresets);
  const policy = settings.get().matchFeedback;
  policy.global.headlineHoldMs = 2400;
  policy.overrides.friend = { intensity: 'strong', soundGain: 80 };
  const result = settings.update({ matchFeedback: policy });
  assert.equal(result.success, true);
  assert.deepEqual(settings.get().matchFeedback, policy);
  assert.deepEqual(settings.audits.at(-1).next.matchFeedback, policy);
  const before = JSON.stringify(settings.get());
  assert.throws(() => settings.update({ timePerQuestion: 20, matchFeedback: { ...policy, overrides: { practice: { headlineHoldMs: 100 } } } }), /headlineHoldMs/);
  assert.equal(JSON.stringify(settings.get()), before);
  assert.equal(settings.update({ expectedConfigRevision: 0, matchFeedback: policy }).conflict, true);
  assert.equal(JSON.stringify(settings.get()), before);
});

for (const [mode, params] of Object.entries({ ...modeParams, friend: { category: 'grammar', isChallenge: 'true' } })) {
  test(`${mode} freezes the resolved feedback configuration at match creation`, () => {
    const settings = createSettings(classicPresets);
    const policy = settings.get().matchFeedback;
    policy.overrides[mode] = { headlineHoldMs: 2400, intensity: 'strong' };
    settings.update({ matchFeedback: policy });
    const existing = matchInit({ matchId: 'existing-feedback' }, logger, settings.nk, params).state;
    assert.equal(existing.matchPacing.feedback.headlineHoldMs, 2400);
    policy.overrides[mode] = { headlineHoldMs: 1200, intensity: 'off' };
    settings.update({ matchFeedback: policy });
    const next = matchInit({ matchId: 'next-feedback' }, logger, settings.nk, params).state;
    assert.equal(existing.matchPacing.feedback.intensity, 'strong');
    assert.equal(next.matchPacing.feedback.intensity, 'off');
    assert.equal(next.matchPacing.feedback.headlineHoldMs, 1200);
  });
}


for (const tickRate of [5, 10]) test(`at ${tickRate} Hz the match loop preserves an earned point-flight beat before opening the next question`, t => {
  const journey = createMatchJourney(t, 'ranked', 120, true, tickRate);
  journey.atMs(3000); journey.atMs(4200); journey.atMs(6200);
  journey.atMs(6800, [journey.answer('u1'), journey.answer('u2')]);
  assert.equal(journey.state.activeRevealDelayMs, 1300);
  const revealEndTick = Math.ceil(6.8 * tickRate) + Math.ceil(1.3 * tickRate);
  journey.tick(revealEndTick - 1); assert.equal(journey.state.phase, 'reveal');
  journey.tick(revealEndTick); assert.equal(journey.state.phase, 'round_intro');
  assert.equal(journey.state.revealDelayMs, 120);
  assert.equal(journey.state.questionReadMs, 2000);
});
