import { assertPlayerProvisioningReady } from '../main/auth-telegram';
import { getCategoriesFromDb, getQuestionsPerMatchForCategory, getResolvedMatchPacingForMode, getTimePerQuestionMs } from '../main/config';
import { clearPlayerGameState, setPlayerGameState } from '../main/friends';
import { randomizeOptionsForQuestions } from '../main/match-helpers';
import { selectCatalogueQuestions } from '../main/question-catalogue';
import { getSelectionPolicy, readSelectionHistory, SelectionContext } from '../main/question-selection';
import { decodeData } from '../main/utils';
import { freezeSavedChallengeAttemptProgression, freezeSavedChallengeQuestions } from './saved-challenge-delivery';
import { checkRateLimit } from '../rate-limiter';

export var SAVED_CHALLENGE_SCORING_VERSION = 'quiz-speed-streak-v1';
export interface SavedChallengeDocument { challenge: any; attempts: any[]; questions: any[]; serverTimeMs: number; attempt?: any; }

function object(value: any): any {
  if (Array.isArray(value) && value.length && typeof value[0] === 'number') value = decodeData(new Uint8Array(value));
  return typeof value === 'string' ? JSON.parse(value) : value;
}
function uuid(value: any): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
function iso(value: any): string | null {
  if (!value) return null;
  var time = typeof value === 'number' ? value : Date.parse(String(value));
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
function millis(value: any): number | null {
  var timestamp = iso(value);
  return timestamp ? Date.parse(timestamp) : null;
}
function rows(value: any): any[] { return Array.isArray(value) ? value : []; }

function publicQuestion(question: any, number: number): any {
  return { questionNumber: number, id: question.id, text: question.questionText,
    options: question.options.slice(), difficulty: question.difficulty, type: question.questionType || 'mcq',
    passage: question.passageText || '', image: question.image || null };
}
function reviewQuestions(questions: any[], attempt: any, revealedOnly = false): any[] {
  var answers = object(attempt.answers) || [];
  var shown = attempt.status === 'completed' ? questions.length : Math.max(0, Number(attempt.question_number || 0) - (attempt.question_shown_at ? 0 : 1));
  var available = revealedOnly ? questions.slice(0, shown) : questions;
  return available.map(function(question, index) {
    var answer = answers.find(function(a: any) { return a.questionIndex === index; });
    return { ...publicQuestion(question, index + 1), correctIndex: question.correctIndex,
      explanation: question.explanation || '', sourceReference: question.sourceReference || '',
      answerIndex: answer ? answer.answerIndex : null, correct: answer ? answer.correct === true : false,
      scoreGained: answer ? Number(answer.scoreGained) || 0 : 0, timeMs: answer ? Number(answer.timeMs) || 0 : null,
      timeout: answer ? answer.timeout === true : false, answered: !!answer };
  });
}

// The database document is internal only. This explicit projection prevents
// hidden scores, future questions and answer keys leaking through raw rows.
export function buildSavedChallengeDTO(document: SavedChallengeDocument, userId: string, detail = true): any {
  var challenge = document.challenge;
  if (!challenge || (challenge.creator_id !== userId && challenge.recipient_id !== userId)
    || (!challenge.published_at && challenge.creator_id !== userId)) throw new Error('Saved challenge not found');
  var mine = document.attempts.find(function(a) { return a.user_id === userId; });
  var opponent = document.attempts.find(function(a) { return a.user_id !== userId; });
  if (!mine || !opponent) throw new Error('Saved challenge attempts unavailable');
  var questions = document.questions || [], answers = object(mine.answers) || [], pacing = object(challenge.pacing);
  var terminal = ['completed', 'expired', 'declined', 'cancelled'].indexOf(challenge.status) >= 0;
  var phase = mine.phase;
  if (mine.status === 'in_progress' && phase === 'reading' && Number(millis(mine.answers_open_at)) <= document.serverTimeMs) phase = 'answering';
  var attempt: any = { status: mine.status, phase: phase, score: Number(mine.score) || 0,
    correct: Number(mine.correct_count) || 0, total: Number(challenge.question_count), answered: answers.length,
    questionNumber: Number(mine.question_number) || 0, startedAt: iso(mine.started_at), completedAt: iso(mine.completed_at),
    completionDeadlineAt: iso(mine.completion_deadline_at), question: null, media: null, reveal: null };
  var current = questions[attempt.questionNumber - 1];
  if (detail && mine.status === 'in_progress' && current) {
    if (phase === 'media_ready') {
      attempt.media = { questionNumber: attempt.questionNumber, questionId: current.id,
        image: current.image, deadlineMs: millis(mine.media_deadline_at) };
    } else if (['reading', 'answering', 'reveal'].indexOf(phase) >= 0) {
      var answersAvailable = phase !== 'reading';
      attempt.question = { ...publicQuestion(current, attempt.questionNumber),
        options: answersAvailable ? current.options.slice() : [], timeLimitMs: Number(pacing.timePerQuestionMs),
        questionShownAtMs: millis(mine.question_shown_at), answersOpenAtMs: millis(mine.answers_open_at),
        answerDeadlineMs: millis(mine.answer_deadline_at), answersAvailable: answersAvailable };
      if (phase === 'reveal') {
        var answer = answers.find(function(a: any) { return a.questionNumber === attempt.questionNumber; });
        if (answer) attempt.reveal = { questionNumber: attempt.questionNumber, correctIndex: current.correctIndex,
          explanation: current.explanation || '', answerIndex: answer.answerIndex, correct: answer.correct,
          scoreGained: answer.scoreGained, timeMs: answer.timeMs, nextAvailableAtMs: millis(mine.next_available_at) };
      }
    }
  }
  if (detail && (mine.status === 'completed' || terminal)) attempt.review = reviewQuestions(questions, mine, true);
  var opponentAttempt: any = { status: opponent.status };
  var result = null;
  if (challenge.status === 'completed' && mine.status === 'completed' && opponent.status === 'completed') {
    opponentAttempt.score = Number(opponent.score) || 0;
    opponentAttempt.correct = Number(opponent.correct_count) || 0;
    opponentAttempt.total = Number(challenge.question_count);
    opponentAttempt.answered = (object(opponent.answers) || []).length;
    if (detail) opponentAttempt.review = reviewQuestions(questions, opponent);
    var creatorAttempt = document.attempts.find(function(a) { return a.user_id === challenge.creator_id; })!;
    var recipientAttempt = document.attempts.find(function(a) { return a.user_id === challenge.recipient_id; })!;
    var creatorScore = Number(creatorAttempt.score), recipientScore = Number(recipientAttempt.score);
    result = { winnerId: creatorScore === recipientScore ? null : creatorScore > recipientScore ? challenge.creator_id : challenge.recipient_id,
      draw: creatorScore === recipientScore, creatorScore: creatorScore, recipientScore: recipientScore };
  }
  return { id: challenge.id, status: challenge.status, categoryId: challenge.category_id, topicName: challenge.topic_name,
    questionCount: Number(challenge.question_count), createdAt: iso(challenge.created_at), publishedAt: iso(challenge.published_at),
    expiresAt: iso(challenge.expires_at), completedAt: iso(challenge.completed_at),
    creator: object(challenge.creator_identity), recipient: object(challenge.recipient_identity),
    myRole: challenge.creator_id === userId ? 'creator' : 'recipient', myAttempt: attempt, opponentAttempt: opponentAttempt,
    result: result, terminalReason: challenge.terminal_reason || null, scoringVersion: challenge.scoring_version, pacing: pacing };
}

function loadDocument(nk: nkruntime.Nakama, challengeId: string, userId: string, detail = true): SavedChallengeDocument | null {
  var result = rows(nk.sqlQuery('SELECT saved_challenge_document($1::uuid,$2::uuid,$3::boolean) AS document', [challengeId, userId, detail]));
  return result.length && result[0].document ? object(result[0].document) : null;
}

export function loadSavedChallengeCompletionFacts(nk: nkruntime.Nakama, challengeId: string, userId: string | null): SavedChallengeDocument | null {
  var result = rows(nk.sqlQuery(`SELECT saved_challenge_document(id,COALESCE($2::uuid,creator_id),true) AS document
    FROM saved_challenges WHERE id=$1::uuid`, [challengeId, userId]));
  var document: SavedChallengeDocument | null = result[0]?.document ? object(result[0].document) : null;
  if (!document) return null;
  if (!userId) return document;
  var attempt = document.attempts.find(function(a) { return a.user_id === userId; });
  if (!attempt || attempt.status !== 'completed') return null;
  return { ...document, attempt: attempt };
}

export function assertNoActiveSavedChallenge(nk: nkruntime.Nakama, userId: string, exceptChallengeId?: string): void {
  var active = rows(nk.sqlQuery(`SELECT challenge_id FROM saved_challenge_attempts WHERE user_id=$1::uuid
    AND status='in_progress' AND completion_deadline_at>clock_timestamp()
    AND ($2::uuid IS NULL OR challenge_id<>$2::uuid) LIMIT 1`, [userId, exceptChallengeId || null]));
  if (active.length) throw new Error('Finish your saved challenge attempt before starting another game');
}

export function maintainSavedChallenges(nk: nkruntime.Nakama, logger: nkruntime.Logger, limit = 100, deadlineMs = Infinity): number {
  if (Date.now() + 500 >= deadlineMs) return 0;
  var due = rows(nk.sqlQuery(`SELECT c.id FROM saved_challenges c WHERE c.status IN('draft','pending') AND (
    (c.status='draft' AND c.created_at+interval '10 minutes'<=clock_timestamp()
      AND EXISTS(SELECT 1 FROM saved_challenge_attempts a WHERE a.challenge_id=c.id AND a.user_id=c.creator_id AND a.status='not_started'))
    OR (c.status='pending' AND c.expires_at<=clock_timestamp()
      AND EXISTS(SELECT 1 FROM saved_challenge_attempts a WHERE a.challenge_id=c.id AND a.user_id=c.recipient_id AND a.status='not_started'))
    OR EXISTS(SELECT 1 FROM saved_challenge_attempts a WHERE a.challenge_id=c.id AND a.status='in_progress' AND (
      a.completion_deadline_at<=clock_timestamp() OR a.media_deadline_at<=clock_timestamp()
      OR (a.phase IN('reading','answering') AND a.answer_deadline_at<=clock_timestamp()))))
    ORDER BY c.created_at,c.id LIMIT $1`, [Math.min(500, Math.max(1, Math.floor(limit)))]));
  var changed = 0;
  for (var index = 0; index < due.length && Date.now() + 500 < deadlineMs; index++) {
    var item = due[index];
    try {
      var result = rows(nk.sqlQuery('SELECT refresh_saved_challenge($1::uuid) AS changed', [item.id]));
      if (result[0]?.changed) changed++;
    } catch (error) { logger.warn('Saved challenge lifecycle failed for ' + item.id + ': ' + error); }
  }
  return changed;
}

var ERROR_MESSAGES: {[code: string]: string} = {
  invalid_request: 'Invalid saved challenge request', not_found: 'Saved challenge not found', unavailable: 'This challenge is unavailable',
  friends_required: 'You can challenge mutual friends', busy: 'Finish your current game before starting this challenge',
  pair_open: 'You already have an open challenge with this friend', outgoing_limit: 'Finish or cancel an outgoing challenge first',
  incoming_limit: 'This friend has too many open challenges', creation_limit: 'Daily challenge limit reached',
  request_conflict: 'This request ID belongs to another challenge', not_started: 'Start the challenge first',
  not_available: 'This action is no longer available', question_mismatch: 'The question changed; refresh the challenge',
  reading: 'The answers have not opened yet', reveal_wait: 'Wait for the next question', media_wait: 'Load the question image first',
};
function failure(code: string, document?: SavedChallengeDocument | null, userId?: string): string {
  return JSON.stringify({ success: false, error: { code: code, message: ERROR_MESSAGES[code] || ERROR_MESSAGES.invalid_request,
    retryable: ['busy', 'reading', 'reveal_wait', 'media_wait', 'question_mismatch'].indexOf(code) >= 0 },
    ...(document && userId ? { challenge: buildSavedChallengeDTO(document, userId) } : {}),
    serverTimeMs: document?.serverTimeMs || Date.now() });
}
function success(document: SavedChallengeDocument, userId: string): string {
  return JSON.stringify({ success: true, challenge: buildSavedChallengeDTO(document, userId), serverTimeMs: document.serverTimeMs });
}
function releaseEndedOwner(nk: nkruntime.Nakama, document: SavedChallengeDocument, userId: string): void {
  var attempt = document.attempts.find(function(a) { return a.user_id === userId; });
  if (attempt && ['completed', 'abandoned'].indexOf(attempt.status) >= 0) clearPlayerGameState(nk, userId, 'saved_challenge:' + document.challenge.id);
}

function mutate(nk: nkruntime.Nakama, userId: string, challengeId: string, request: any, progression?: any): any {
  var result = rows(nk.sqlQuery(`SELECT mutate_saved_challenge($1::uuid,$2::uuid,$3::text,$4::integer,$5::integer,$6::text,$7::jsonb) AS result`,
    [userId, challengeId, request.operation, request.questionNumber ?? null, request.answerIndex ?? null,
      request.mediaStatus ?? null, progression ? JSON.stringify(progression) : null]));
  if (!result.length) throw new Error('Saved challenge service unavailable');
  return object(result[0].result);
}

export function rpcSavedChallenges(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId || !uuid(ctx.userId)) throw new Error('Authentication required');
  assertPlayerProvisioningReady(nk, ctx.userId);
  var userId = ctx.userId.toLowerCase(), request: any;
  try { request = JSON.parse(payload || '{}'); } catch (_) { return failure('invalid_request'); }
  if (!request || typeof request !== 'object' || Array.isArray(request) || (payload && payload.length > 4000)
    || ['list', 'get', 'create', 'start', 'answer', 'next', 'media_ready', 'decline', 'cancel'].indexOf(request.operation) < 0
    || (request.userId && request.userId !== userId)) return failure('invalid_request');
  checkRateLimit(ctx, logger, nk, request.operation === 'create' ? 'saved_challenge_create'
    : ['start', 'answer', 'next', 'media_ready'].indexOf(request.operation) >= 0 ? 'saved_challenge_play'
    : ['decline', 'cancel'].indexOf(request.operation) >= 0 ? 'saved_challenge_manage' : 'saved_challenge_read');
  var owner = rows(nk.sqlQuery(`SELECT id FROM users WHERE id=$1::uuid AND (disable_time IS NULL OR disable_time<='1970-01-02 00:00:00 UTC')`, [userId]));
  if (!owner.length) throw new Error('Authentication required');
  if (request.operation === 'list') {
    if (request.limit !== undefined && (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > 50)) return failure('invalid_request');
    var limit = request.limit || 20, cursor: any = null;
    if (request.cursor != null) {
      try { cursor = typeof request.cursor === 'string' && request.cursor.length <= 300 ? JSON.parse(request.cursor) : null; } catch (_) { return failure('invalid_request'); }
      if (!cursor || !uuid(cursor.id) || !iso(cursor.at)) return failure('invalid_request');
    }
    // Do not leave an active timeout hidden behind a stale list summary.
    var open = rows(nk.sqlQuery(`SELECT id FROM saved_challenges WHERE status IN('draft','pending')
      AND (creator_id=$1::uuid OR (recipient_id=$1::uuid AND published_at IS NOT NULL)) ORDER BY id LIMIT 30`, [userId]));
    open.forEach(function(item) { nk.sqlQuery('SELECT refresh_saved_challenge($1::uuid)', [item.id]); });
    var openItems = rows(nk.sqlQuery(`SELECT id,saved_challenge_document(id,$1::uuid,false) AS document FROM saved_challenges
      WHERE status IN('draft','pending') AND (creator_id=$1::uuid OR (recipient_id=$1::uuid AND published_at IS NOT NULL))
      ORDER BY created_at DESC,id DESC`, [userId]));
    var openDocuments = openItems.map(function(item) { return object(item.document) as SavedChallengeDocument; });
    var openDTOs = openDocuments.map(function(document) { return buildSavedChallengeDTO(document, userId, false); });
    var completedCount = rows(nk.sqlQuery(`SELECT count(*)::integer AS count FROM saved_challenges WHERE status IN('completed','expired','declined','cancelled')
      AND (creator_id=$1::uuid OR (recipient_id=$1::uuid AND published_at IS NOT NULL))`, [userId]));
    var items = rows(nk.sqlQuery(`SELECT id,created_at,saved_challenge_document(id,$1::uuid,false) AS document FROM saved_challenges
      WHERE (creator_id=$1::uuid OR (recipient_id=$1::uuid AND published_at IS NOT NULL))
        AND ($2::timestamptz IS NULL OR (created_at,id)<($2::timestamptz,$3::uuid))
      ORDER BY created_at DESC,id DESC LIMIT $4`, [userId, cursor?.at || null, cursor?.id || null, limit + 1]));
    var more = items.length > limit; if (more) items.pop();
    var last = items[items.length - 1], documents = items.map(function(item) { return object(item.document) as SavedChallengeDocument; });
    documents.forEach(function(document) { releaseEndedOwner(nk, document, userId); });
    return JSON.stringify({ success: true, challenges: documents.map(function(document) { return buildSavedChallengeDTO(document, userId, false); }),
      openChallenges: openDTOs, counts: { yourTurn: openDTOs.filter(function(dto) { return ['not_started','in_progress'].indexOf(dto.myAttempt.status) >= 0; }).length,
        waiting: openDTOs.filter(function(dto) { return dto.myAttempt.status === 'completed'; }).length,
        completed: Number(completedCount[0]?.count || 0) },
      activeChallengeId: openDTOs.find(function(dto) { return dto.myAttempt.status === 'in_progress'; })?.id || null,
      nextCursor: more && last ? JSON.stringify({ at: last.created_at, id: last.id }) : null,
      serverTimeMs: documents.length ? documents[0].serverTimeMs : Date.now() });
  }
  if (request.operation === 'create') {
    if (!uuid(request.friendId) || !uuid(request.requestId) || request.friendId.toLowerCase() === userId
      || typeof request.categoryId !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(request.categoryId)) return failure('invalid_request');
    request.friendId = request.friendId.toLowerCase(); request.requestId = request.requestId.toLowerCase();
    var prior = rows(nk.sqlQuery('SELECT id,recipient_id,category_id FROM saved_challenges WHERE creator_id=$1::uuid AND request_id=$2::uuid', [userId, request.requestId]));
    if (prior.length) {
      if (prior[0].recipient_id !== request.friendId || prior[0].category_id !== request.categoryId) return failure('request_conflict');
      mutate(nk, userId, prior[0].id, { operation: 'get' });
      var duplicate = loadDocument(nk, prior[0].id, userId);
      return duplicate ? success(duplicate, userId) : failure('not_found');
    }
    var permissionRows = rows(nk.sqlQuery('SELECT direct_chat_permission($1::uuid,$2::uuid) AS permission', [userId, request.friendId]));
    var permission = permissionRows[0]?.permission;
    if (permission !== 'allowed') return failure(permission === 'friends_required' ? 'friends_required' : 'unavailable');
    // Each cleanup invocation releases its pair lock before another is acquired.
    var oldOpen = rows(nk.sqlQuery(`SELECT id FROM saved_challenges WHERE status IN('draft','pending')
      AND (creator_id=$1::uuid OR recipient_id=$2::uuid) ORDER BY id LIMIT 30`, [userId, request.friendId]));
    oldOpen.forEach(function(item) { nk.sqlQuery('SELECT refresh_saved_challenge($1::uuid)', [item.id]); });
    var categories = getCategoriesFromDb(nk, logger, true), category = categories[request.categoryId];
    if (!category) return failure('invalid_request');
    var count = getQuestionsPerMatchForCategory(nk, logger, request.categoryId);
    var policy = getSelectionPolicy(nk, logger);
    // The indexed selector provides full-bank content identity deduplication even
    // when live games use the legacy rollout. Preserve configured difficulty/history.
    policy.version = 2;
    var selection: SelectionContext = { policy: policy,
      history: readSelectionHistory(nk, logger, [userId, request.friendId], request.categoryId, count, policy) };
    var questions = randomizeOptionsForQuestions(selectCatalogueQuestions(request.categoryId, count, nk, logger, selection));
    if (questions.length !== count) return failure('unavailable');
    questions = freezeSavedChallengeQuestions(nk, logger, questions);
    var pacing = getResolvedMatchPacingForMode(nk, logger, 'ranked');
    var configured = category.useGlobalAnswerTime === false ? Number(category.timePerQuestion) * 1000 : getTimePerQuestionMs(nk, logger);
    var timing = { questionReadMs: pacing.questionReadMs || 0, timePerQuestionMs: Math.max(5000, Math.min(200000, Math.floor(configured))),
      revealDelayMs: Math.max(0, Math.min(60000, Math.floor(pacing.revealDelayMs))), mediaWaitMs: 10000 };
    var createdRows = rows(nk.sqlQuery('SELECT create_saved_challenge($1::uuid,$2::uuid,$3::uuid,$4::text,$5::text,$6::jsonb,$7::jsonb,$8::jsonb) AS result',
      [userId, request.friendId, request.requestId, request.categoryId, category.name, JSON.stringify(questions), JSON.stringify(timing), JSON.stringify(selection)]));
    var created = createdRows.length ? object(createdRows[0].result) : null;
    if (!created) throw new Error('Saved challenge service unavailable');
    if (created.errorCode) return failure(created.errorCode);
    var document = loadDocument(nk, created.challengeId, userId);
    return document ? success(document, userId) : failure('not_found');
  }
  if (!uuid(request.challengeId)) return failure('invalid_request');
  var challengeId = request.challengeId.toLowerCase();
  if (['answer', 'next', 'media_ready'].indexOf(request.operation) >= 0
    && (!Number.isInteger(request.questionNumber) || request.questionNumber < 1 || request.questionNumber > 1000)) return failure('invalid_request');
  if (request.operation === 'answer' && (!Number.isInteger(request.answerIndex) || request.answerIndex < 0 || request.answerIndex > 5)) return failure('invalid_request');
  if (request.operation === 'media_ready' && ['ready', 'failed'].indexOf(request.mediaStatus) < 0) return failure('invalid_request');
  if (request.operation === 'start') {
    // Release each old relationship lock before acquiring the new challenge's
    // lock. Three players resuming across overlapping pairs must not form a
    // cycle of old/new relationship locks inside one database transaction.
    var expiredOwn = rows(nk.sqlQuery(`SELECT challenge_id FROM saved_challenge_attempts WHERE user_id=$1::uuid
      AND status='in_progress' AND completion_deadline_at<=clock_timestamp()`, [userId]));
    expiredOwn.forEach(function(item) { nk.sqlQuery('SELECT refresh_saved_challenge($1::uuid)', [item.challenge_id]); });
  }
  var refresh = mutate(nk, userId, challengeId, { operation: 'get' });
  if (refresh.errorCode) return failure(refresh.errorCode);
  var current = loadDocument(nk, challengeId, userId);
  if (!current) return failure('not_found');
  if (request.operation === 'get') { releaseEndedOwner(nk, current, userId); return success(current, userId); }
  var mine = current.attempts.find(function(a) { return a.user_id === userId; }), claimed = false, progression: any;
  if (request.operation === 'start' && mine?.status === 'not_started' && ['draft', 'pending'].indexOf(current.challenge.status) >= 0) {
    try {
      setPlayerGameState(nk, userId, 'saved_challenge', 'saved_challenge:' + challengeId); claimed = true;
    } catch (_) { return failure('busy', current, userId); }
    try { progression = freezeSavedChallengeAttemptProgression(nk, logger, userId, current.questions); }
    catch (error) { clearPlayerGameState(nk, userId, 'saved_challenge:' + challengeId); throw error; }
  }
  var receipt: any;
  try { receipt = mutate(nk, userId, challengeId, request, progression); }
  catch (error) {
    // An acknowledgement can be lost after commit. Retain a provisional owner
    // unless a durable read proves the attempt never became active.
    if (claimed) {
      try {
        var proof = loadDocument(nk, challengeId, userId);
        if (proof && proof.attempts.find(function(a) { return a.user_id === userId; })?.status !== 'in_progress') clearPlayerGameState(nk, userId, 'saved_challenge:' + challengeId);
      } catch (_) { /* Preserve the claim until its lease/attempt deadline resolves. */ }
    }
    throw error;
  }
  current = loadDocument(nk, challengeId, userId);
  if (receipt.errorCode) {
    if (claimed && current?.attempts.find(function(a) { return a.user_id === userId; })?.status !== 'in_progress') clearPlayerGameState(nk, userId, 'saved_challenge:' + challengeId);
    return failure(receipt.errorCode, current, userId);
  }
  if (!current) return failure('not_found');
  releaseEndedOwner(nk, current, userId);
  return success(current, userId);
}
