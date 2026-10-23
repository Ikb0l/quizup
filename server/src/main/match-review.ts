// A single participant view, shared by reconnect recovery and completed-match archives.
// questionsAsked includes the current unrevealed question and must not be used here.
export function buildParticipantReview(state: any, userId: string): any[] {
  var player = state.players && state.players[userId];
  if (!player || player.isBot) return [];
  var opponentId = Object.keys(state.players).find(function(id) { return id !== userId; });
  var opponent = opponentId ? state.players[opponentId] : null;
  var myAnswers: {[index: number]: any} = {};
  var opponentAnswers: {[index: number]: any} = {};
  (player.answers || []).forEach(function(answer: any) { myAnswers[answer.questionIndex] = answer; });
  if (opponent) (opponent.answers || []).forEach(function(answer: any) { opponentAnswers[answer.questionIndex] = answer; });
  var count = Math.min(state.revealedQuestionCount || 0, (state.questions || []).length);
  var questions: any[] = [];
  for (var index = 0; index < count; index++) {
    var question = state.questions[index];
    var mine = myAnswers[index];
    var theirs = opponentAnswers[index];
    questions.push({
      questionId: question.id || '',
      questionNumber: index + 1,
      questionText: question.questionText || question.text || '',
      passage: question.passageText || question.passage_text || '',
      ...(question.image ? { image: { ...question.image } } : {}),
      options: (question.options || []).slice(),
      correctIndex: question.correctIndex,
      explanation: question.explanation || '',
      myAnswerIndex: mine ? mine.answerIndex : null,
      myCorrect: mine ? mine.correct === true : false,
      myTimeMs: mine ? mine.timeMs : null,
      ...(mine ? { myStreak: mine.streakAfter, myScoreGained: mine.scoreGained } : {}),
      ...(mine && mine.scoreBreakdown ? { myScoreBreakdown: mine.scoreBreakdown } : {}),
      ...(mine && mine.blockLength ? { blockLength: mine.blockLength, timeLimitMs: mine.timeLimitMs } : {}),
      opponentAnswerIndex: theirs ? theirs.answerIndex : null,
      opponentCorrect: theirs ? theirs.correct === true : false,
      ...(theirs ? { opponentScoreGained: theirs.scoreGained } : {}),
    });
  }
  return questions;
}

export function buildCompletedMatchArchive(state: any, completedAt: number): any[] {
  if (state.phase !== 'ended' || !state.lastMatchEnd || !state.matchId || !(state.questionsAsked > 0)) return [];
  var outcome = state.lastMatchEnd;
  var players = Object.keys(state.players || {}).map(function(id) { return state.players[id]; });
  var mode = state.isTournament ? 'tournament' : state.practiceMode ? 'practice'
    : state.isChallenge ? 'challenge' : state.botMatch ? 'bot' : 'ranked';
  var cancelled = ['all_disconnected', 'waiting_timeout', 'insufficient_questions', 'media_unavailable', 'terminated',
    'tournament_cancelled', 'configuration_unavailable', 'ranked_reset', 'cancelled'].indexOf(outcome.reason) >= 0
    || (mode === 'practice' && outcome.reason !== 'completed');
  return players.filter(function(player) { return !player.isBot; }).map(function(player) {
    var opponent = players.find(function(other) { return other.oderId !== player.oderId; });
    var questions = buildParticipantReview(state, player.oderId);
    var rating = (outcome.mmrChanges || {})[player.oderId] || {};
    var result = cancelled ? 'cancelled' : mode === 'practice' ? 'completed'
      : !outcome.winnerId ? 'draw' : outcome.winnerId === player.oderId ? 'win' : 'loss';
    return {
      userId: player.oderId,
      matchId: state.matchId,
      completedAt: completedAt,
      category: state.category,
      mode: mode,
      result: result,
      summary: {
        matchId: state.matchId, category: state.category, mode: mode, result: result,
        opponentId: opponent ? opponent.oderId : '', opponentName: opponent ? opponent.username : '',
        playerScore: player.score || 0, opponentScore: opponent ? opponent.score || 0 : 0,
        mmrChange: rating.change || 0, newMmr: rating.newMmr ?? player.mmr,
        correctAnswers: questions.filter(function(question) { return question.myCorrect; }).length,
        totalQuestions: state.questionsAsked, timestamp: completedAt,
        isFriendChallenge: state.isChallenge === true, isBotMatch: !!(opponent && opponent.isBot),
        isPractice: state.practiceMode === true, reason: outcome.reason || 'completed', reviewAvailable: true,
      },
      review: {
        schemaVersion: 1, questions: questions,
        matchPacing: state.matchPacing ? JSON.parse(JSON.stringify(state.matchPacing)) : null,
        tournamentId: state.tournamentId || null, tournamentMatchId: state.tournamentMatchId || null,
      },
    };
  });
}
