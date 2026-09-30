import { INITIAL_PROGRESSION_CATALOGUE } from './catalogue';
import { LevelProgress, ProgressionRules } from './contracts';

export function progressionLevel(xp: number, thresholds: number[]): LevelProgress {
  if (!Number.isSafeInteger(xp) || xp < 0 || !thresholds.length) throw new Error('INVALID_XP');
  var index = 0;
  while (index + 1 < thresholds.length && xp >= thresholds[index + 1]) index++;
  var next = index + 1 < thresholds.length ? thresholds[index + 1] : null;
  return { xp: xp, level: index + 1, levelStartXp: thresholds[index], nextLevelXp: next, xpIntoLevel: xp - thresholds[index], xpRemaining: next === null ? 0 : next - xp, maxLevel: thresholds.length };
}

/** Preview reference; only the PostgreSQL evaluator writes awards. */
export function previewProgressionAward(input: any, rules: ProgressionRules = INITIAL_PROGRESSION_CATALOGUE.rules): any {
  var n = input.plannedQuestions;
  if (!Number.isSafeInteger(n) || n < 0 || n > 1000 || !Array.isArray(input.questions) || input.questions.length > n) throw new Error('INVALID_SOURCE');
  var secondary = input.mode === 'practice' || input.mode === 'challenge' || input.mode === 'friend_challenge' || input.mode === 'bot' || input.opponentIsBot === true;
  var multiplier = secondary ? rules.secondaryMultiplier : 1;
  var natural = input.reason === 'completed' || input.reason === 'normal' || input.reason === 'questions_complete';
  var questionsEligible = natural || ((input.reason === 'surrender' || input.reason === 'forfeit' || input.reason === 'disconnect' || input.reason === 'afk') && input.winnerId === input.userId);
  var accepted = input.questions.filter(function(q: any) { return q.accepted === true; }).length;
  var engaged = natural && n >= 3 && accepted >= Math.ceil(n * .8);
  var fresh = 0, correct = 0, requestedQuestions = 0, grantedQuestions = 0;
  var totalRemaining = Math.max(0, rules.dailyCap - (input.dailyEarned || 0));
  var secondaryRemaining = Math.max(0, rules.secondaryDailyCap - (input.secondaryEarned || 0));
  var seen: { [key: string]: boolean } = {}; var topics: { [key: string]: number } = {};
  function allocate(amount: number, secondaryComponent: boolean): number { var granted = Math.min(amount,totalRemaining,secondaryComponent ? secondaryRemaining : totalRemaining); totalRemaining -= granted; if (secondaryComponent) secondaryRemaining -= granted; return granted; }
  input.questions.forEach(function(q: any) {
    if (!questionsEligible || !q.accepted || q.fresh === false || seen[q.itemId]) return;
    seen[q.itemId] = true; fresh++; if (q.correct) correct++;
    var amount = Math.floor((rules.attemptXp + (q.correct ? rules.correctXp : 0)) * multiplier);
    var grant = allocate(amount, secondary); requestedQuestions += amount; grantedQuestions += grant;
    topics[q.topicId] = (topics[q.topicId] || 0) + grant;
  });
  var completion = engaged ? Math.floor(rules.completionPerQuestion * Math.min(fresh,rules.completionQuestionCap) * multiplier) : 0;
  var qualifiedWin = !secondary && engaged && input.winnerId === input.userId && Number.isSafeInteger(input.opponentAnswered) && input.opponentAnswered >= Math.ceil(n*.8) && fresh >= Math.min(3,n) && (input.opponentEncounters || 0) < 3;
  var win = qualifiedWin ? rules.winXp : 0;
  var qualifiesDay = engaged && (input.dayFreshAttempts || 0) + fresh >= 5 && (input.dayFreshCorrect || 0) + correct >= 1;
  var daily = qualifiesDay && !input.dailyBonusGranted ? rules.dailyXp : 0;
  var components = [{key:'questions',requested:requestedQuestions,granted:grantedQuestions},{key:'completion',requested:completion,granted:allocate(completion,secondary)},{key:'competitive_win',requested:win,granted:allocate(win,false)},{key:'learning_day',requested:daily,granted:allocate(daily,false)}];
  return { components:components,delta:components.reduce(function(n,c){return n+c.granted;},0),topicDelta:grantedQuestions,topics:topics,freshAttempts:fresh,freshCorrect:correct,engaged:engaged,achievementMatch:engaged && n>=7 && fresh>=Math.ceil(n*.8) && correct>0,perfect:engaged && n>=7 && fresh===n && correct===n,qualifiedWin:qualifiedWin,qualifiesDay:qualifiesDay };
}
