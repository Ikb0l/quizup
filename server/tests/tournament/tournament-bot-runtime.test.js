const test = require('node:test');
const assert = require('node:assert/strict');

const { scheduleBotAnswer } = require('../../build/main/match-helpers.js');
const { matchInit, ensureBotPlayer } = require('../../build/main/match-handlers.js');

function createLogger() {
  return {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  };
}

function withMockedRandom(values, fn) {
  const original = Math.random;
  let index = 0;
  Math.random = () => {
    const value = index < values.length ? values[index] : values[values.length - 1];
    index += 1;
    return value;
  };
  try {
    fn();
  } finally {
    Math.random = original;
  }
}

test('tournament opponents show their frozen bot MMR, including zero, without changing ordinary bots', () => {
  const nk = {
    sqlQuery: sql => sql.includes('FROM categories')
      ? [{ id: 'science', category_key: 'science', name: 'Science', is_active: true }] : [],
    storageRead: () => [],
  };
  for (const rating of [0, 2345, 10000, null]) {
    const { state } = matchInit({ matchId: 'match' }, createLogger(), nk, {
      category: 'science', bot: 'true', isTournament: String(rating !== null),
      tournamentBotMmr: String(rating ?? 2345),
    });
    state.players.human = { mmr: 1300 };
    ensureBotPlayer(state, createLogger());
    assert.equal(state.players[state.botId].mmr, rating ?? 1300);
    assert.equal(state.players.human.mmr, 1300);
    assert.equal(state.ratingPolicy.global, false);
    assert.equal(state.ratingPolicy.topic, false);
  }
});

function scheduledAnswer(profile, round, difficulty, random) {
  const state = { botMatch: true, botId: 'bot', players: { bot: {} }, currentQuestionIndex: 0,
    questions: [{ options: ['A', 'B', 'C', 'D'], correctIndex: 0, difficulty }],
    timePerQuestionMs: 5000, questionReadMs: 2000, tickRate: 5, tournamentRound: round,
    botDifficultyProfile: profile };
  withMockedRandom(random, () => scheduleBotAnswer(state, 10, createLogger()));
  const bot = state.players.bot;
  return { delay: (bot.botAnswerTick - 10) * 200, index: bot.botAnswerIndex };
}

test('tournament delay bounds apply after reading and tighten in later rounds at the native tick rate', () => {
  const difficulty = { minDelayMs: 400, maxDelayMs: 1300, roundDelayReductionMs: 300 };
  const delay = (round, roll) => scheduledAnswer(difficulty, round, 'medium', [roll, 0]).delay;
  assert.equal(delay(1, 0), 400);
  assert.equal(delay(1, 0.9999), 1200);
  assert.equal(delay(2, 0.9999), 1000);
  assert.equal(delay(6, 0.9999), 400);
  // No server tick falls in this range. The first tick after the minimum wins.
  assert.equal(scheduledAnswer({ minDelayMs: 250, maxDelayMs: 300 }, 1, 'easy', [0, 0]).delay, 400);
});

test('round bonus, question adjustments and accuracy bounds interact independently of near misses', () => {
  const profile = { baseAccuracy: 0.6, minAccuracy: 0.58, maxAccuracy: 0.67,
    roundAccuracyBonus: 0.04, nearMissChance: 0 };
  const answer = (round, difficulty, roll) =>
    scheduledAnswer(profile, round, difficulty, [0, roll, 0.5, 0.99]).index;
  assert.equal(answer(1, 'medium', 0.61), 3);
  assert.equal(answer(2, 'medium', 0.61), 0);
  assert.equal(answer(1, 'easy', 0.61), 0);
  assert.equal(answer(1, 'hard', 0.57), 0);
  assert.equal(answer(1, 'hard', 0.59), 3);
  assert.equal(answer(6, 'medium', 0.68), 3);
  profile.nearMissChance = 1;
  assert.equal(answer(6, 'medium', 0.68), 1);
});

test('the shortest timer bounds both inherited and custom bot delays before the closing tick', () => {
  for (const tickRate of [5,10]) for (const botDifficultyProfile of [
    undefined, {minDelayMs: 6000, maxDelayMs: 6000}, {minDelayMs: 900, maxDelayMs: 60000},
  ]) for (const random of [0, 0.99999]) {
    const state = { botMatch:true, botId:'bot', players:{bot:{}}, currentQuestionIndex:0,
      questions:[{options:['A','B'], correctIndex:0}], timePerQuestionMs:5000, tickRate, botDifficultyProfile };
    withMockedRandom([random,0], () => scheduleBotAnswer(state, 10, createLogger()));
    assert.ok(state.players.bot.botAnswerTick > 10);
    assert.ok(state.players.bot.botAnswerTick < 10 + 5*tickRate);
  }
});

test('scheduleBotAnswer uses tournament difficulty profile for strong bot accuracy', () => {
  const state = {
    botMatch: true,
    botId: 'bot_1',
    tickRate: 10,
    timePerQuestionMs: 15000,
    tournamentRound: 4,
    botDifficultyProfile: {
      baseAccuracy: 0.92,
      minAccuracy: 0.7,
      maxAccuracy: 0.99,
      roundAccuracyBonus: 0.02,
      minDelayMs: 1000,
      maxDelayMs: 1200,
      roundDelayReductionMs: 50,
      nearMissChance: 1,
    },
    players: {
      bot_1: {
        oderId: 'bot_1',
        answeredCurrent: false,
      },
    },
    currentQuestionIndex: 0,
    questions: [
      {
        correctIndex: 1,
        options: ['A', 'B', 'C', 'D'],
        difficulty: 'medium',
      },
    ],
  };

  withMockedRandom([0, 0.3], () => {
    scheduleBotAnswer(state, 100, createLogger());
  });

  assert.equal(state.players.bot_1.botAnswerIndex, 1);
  assert.ok(state.players.bot_1.botAnswerTick > 100);
});

test('scheduleBotAnswer produces near-miss wrong answers for tournament bots', () => {
  const state = {
    botMatch: true,
    botId: 'bot_2',
    tickRate: 10,
    timePerQuestionMs: 15000,
    tournamentRound: 1,
    botDifficultyProfile: {
      baseAccuracy: 0.2,
      minAccuracy: 0.2,
      maxAccuracy: 0.2,
      roundAccuracyBonus: 0,
      minDelayMs: 1000,
      maxDelayMs: 1000,
      roundDelayReductionMs: 0,
      nearMissChance: 1,
    },
    players: {
      bot_2: {
        oderId: 'bot_2',
        answeredCurrent: false,
      },
    },
    currentQuestionIndex: 0,
    questions: [
      {
        correctIndex: 2,
        options: ['A', 'B', 'C', 'D'],
        difficulty: 'hard',
      },
    ],
  };

  // delay roll, wrong-answer roll (> accuracy), near-miss roll, near-miss candidate roll
  withMockedRandom([0, 0.95, 0, 0], () => {
    scheduleBotAnswer(state, 200, createLogger());
  });

  assert.notEqual(state.players.bot_2.botAnswerIndex, 2);
  assert.equal(Math.abs(state.players.bot_2.botAnswerIndex - 2), 1);
  assert.ok(state.players.bot_2.botAnswerTick > 200);
});
