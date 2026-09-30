// Overtime is frozen at admission. Extra questions remain private until a tied
// block finishes; they are never part of the played-question or reward totals.
export var OVERTIME_SCHEDULE = [3, 5, 7];
export var OVERTIME_MAX_EXTRA_QUESTIONS = 15;
export var MATCH_QUESTION_HARD_CAP = 1000;

export function createOvertimeRules(regulationQuestions: number, enabled: boolean): any {
  if (!Number.isInteger(regulationQuestions) || regulationQuestions < 1
    || regulationQuestions + (enabled ? OVERTIME_MAX_EXTRA_QUESTIONS : 0) > MATCH_QUESTION_HARD_CAP) {
    throw new Error('Question count exceeds the overtime match limit');
  }
  return { version: 1, enabled: enabled, regulationQuestions: regulationQuestions,
    schedule: enabled ? OVERTIME_SCHEDULE.slice() : [], blockIndex: 0,
    blockStartIndex: 0, blockLength: regulationQuestions };
}

export function initializeMatchQuestions(state: any, selected: any[]): void {
  var rules = state.overtime || createOvertimeRules(state.questionsPerMatch, false);
  var needed = rules.regulationQuestions + (rules.enabled ? OVERTIME_MAX_EXTRA_QUESTIONS : 0);
  if (!Array.isArray(selected) || selected.length !== needed) throw new Error('Insufficient unique match questions');
  var seen: {[id: string]: boolean} = {};
  var content: {[key: string]: boolean} = {};
  selected.forEach(function(question) {
    if (!question || typeof question.id !== 'string' || !question.id || seen[question.id]) {
      throw new Error('Repeated or invalid match question identity');
    }
    seen[question.id] = true;
    if (state.selectionPolicy && state.selectionPolicy.version === 2 && question.selectionKey) {
      if (content[question.selectionKey]) throw new Error('Repeated playable match content');
      content[question.selectionKey] = true;
    }
  });
  state.overtime = rules;
  state.questions = selected.slice(0, rules.regulationQuestions);
  state.overtimeReserveQuestions = selected.slice(rules.regulationQuestions);
}

export function matchScoresTied(state: any): boolean {
  var ids = Object.keys(state.players || {});
  return ids.length === 2 && Number.isFinite(state.players[ids[0]].score)
    && state.players[ids[0]].score === state.players[ids[1]].score;
}

export function advanceOvertime(state: any): 'started' | 'finished' | 'unavailable' {
  var rules = state.overtime;
  // Only a fully revealed block can authorize another one. A surrender or a
  // disconnect must never accidentally turn into another fifteen questions.
  if (!rules || !rules.enabled || !matchScoresTied(state)
    || state.currentQuestionIndex !== state.questions.length
    || (state.revealedQuestionCount || 0) < state.questions.length
    || rules.blockIndex >= rules.schedule.length) return 'finished';
  var count = rules.schedule[rules.blockIndex];
  var reserve = state.overtimeReserveQuestions;
  if (!Array.isArray(reserve) || reserve.length < count
    || state.questions.length + count > MATCH_QUESTION_HARD_CAP) return 'unavailable';
  var seen: {[id: string]: boolean} = {};
  state.questions.forEach(function(question: any) { seen[question.id] = true; });
  var next = reserve.slice(0, count);
  for (var index = 0; index < next.length; index++) {
    if (!next[index] || !next[index].id || seen[next[index].id]) return 'unavailable';
    seen[next[index].id] = true;
  }
  rules.blockStartIndex = state.questions.length;
  rules.blockLength = count;
  rules.blockIndex++;
  state.questions = state.questions.concat(next);
  state.overtimeReserveQuestions = reserve.slice(count);
  Object.keys(state.players).forEach(function(id) {
    var player = state.players[id];
    player.peakStreak = Math.max(player.peakStreak || 0, player.streak || 0);
    player.streak = 0;
  });
  return 'started';
}

export function getMatchStageMetadata(state: any): any {
  var rules = state.overtime;
  var regulation = rules ? rules.regulationQuestions : state.questionsPerMatch || (state.questions || []).length;
  var length = rules ? rules.blockLength : regulation;
  var start = rules ? rules.blockStartIndex : 0;
  var absolute = Math.max(1, Math.min((state.currentQuestionIndex || 0) + 1, (state.questions || []).length || regulation));
  return { regulationQuestions: regulation, overtimeEnabled: !!(rules && rules.enabled),
    stage: rules && rules.blockIndex > 0 ? 'overtime' : 'regulation',
    overtimeBlock: rules ? rules.blockIndex : 0,
    blockQuestionNumber: Math.max(1, absolute - start), blockLength: length,
    absoluteQuestionNumber: absolute, lastQuestionOfStage: absolute === start + length,
    tiebreakRequired: state.tiebreakRequired === true };
}
