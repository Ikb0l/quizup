// Domain fixture SQL mocks are isolated from the separately tested atomic audit adapter.
require('node:test').mock.method(require('../../build/main/admin-mutation-audit.js'), 'withAdminMutationAudit', nk => nk);
const test = require('node:test');
const assert = require('node:assert/strict');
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

function createMatchJourney(mode, revealDelayMs) {
  const settings = createSettings({ ...classicPresets, revealDelayMs });
  const state = matchInit({ matchId: 'timing-match' }, logger, settings.nk, modeParams[mode]).state;
  state.questions = ['q1', 'q2'].map(id => ({
    id, questionText: id, options: ['A', 'B'], correctIndex: 1,
    explanation: 'Explanation', difficulty: 'medium', questionType: 'mcq',
  }));
  const player = id => ({
    oderId: id, username: id, score: 0, streak: 0, answers: [],
    connected: true, answeredCurrent: false, isBot: false,
  });
  state.players = { u1: player('u1'), u2: player('u2') };
  state.questionSequenceClients = { s1: { userId: 'u1', sessionId: 's1' }, s2: { userId: 'u2', sessionId: 's2' } };
  state.playerSessions = { u1: { s1: true }, u2: { s2: true } };
  state.phase = 'countdown';
  const messages = [];
  const dispatcher = { broadcastMessage: (code, data) => messages.push({ code, data: JSON.parse(data) }) };
  return {
    state, messages, settings,
    tick: (tick, answers = []) => matchLoop({}, logger, settings.nk, dispatcher, tick, state, answers),
    answer: userId => ({
      opCode: 10, sender: { userId }, data: JSON.stringify({ answerIndex: 1, questionNumber: 1, questionId: 'q1' }),
    }),
  };
}

for (const mode of ['ranked', 'tournament']) {
  test(`${mode} keeps reveal delay separate from countdown, round slate and reading`, () => {
    const journey = createMatchJourney(mode, 1000);
    assert.equal(journey.state.tickRate, 5);
    journey.tick(14); assert.equal(journey.state.phase, 'countdown');
    journey.tick(15); assert.equal(journey.state.phase, 'round_intro');
    journey.tick(21); assert.equal(journey.state.phase, 'question');
    journey.tick(31);
    journey.tick(34, [journey.answer('u1')]);
    assert.equal(journey.state.phase, 'question', 'One answer must not advance a two-player round');
    journey.tick(35, [journey.answer('u2')]); assert.equal(journey.state.phase, 'reveal');
    journey.tick(39); assert.equal(journey.state.phase, 'reveal');
    journey.tick(40); assert.equal(journey.state.phase, 'round_intro');
    assert.equal(journey.state.currentQuestionIndex, 1);
    journey.tick(46); assert.equal(journey.state.phase, 'question');
    assert.equal(journey.state.questionShownTick, 46);
    assert.equal(journey.state.questionStartTick, 56);
    assert.equal(journey.messages.filter(message => message.code === 21).length, 1);
    assert.equal(journey.messages.filter(message => message.code === 23).length, 2);
    assert.equal(journey.messages.filter(message => message.code === 20).length, 3);
  });
}

test('zero reveal override proceeds into the next round without falling back to five seconds', () => {
  const journey = createMatchJourney('ranked', 0);
  journey.tick(15); journey.tick(21); journey.tick(31);
  journey.tick(34, [journey.answer('u1'), journey.answer('u2')]);
  assert.equal(journey.state.phase, 'reveal');
  journey.tick(35);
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
