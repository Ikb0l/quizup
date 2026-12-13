import { buildCompletedMatchArchive } from '../main/match-review';
import { acceptedProgressionAnswer, freezeProgressionContext, freezeProgressionQuestions } from '../main/progression/sources';
import { applyProgressionSource, isProgressionEligible } from '../main/progression/service';
import { saveMatchHistory, updatePlayerStats } from '../main/mmr';
import { persistQuestionExposure } from '../main/question-selection';
import { applyStorageEffects } from '../main/storage-effects';
import { requireServiceRpcAuth } from '../main/service-rpc-auth';
import { getUserNotificationPreferences, isWithinQuietHours, normalizeQuietHour } from './notifications';
import { getUserLocale, getUserTelegramId, savedChallengeDeepLinkPayload, sendPushNotification, TelegramDeliveryResult } from '../telegram-bot';
import { loadSavedChallengeCompletionFacts, maintainSavedChallenges } from './saved-challenges';

function rows(value: any): any[] { return Array.isArray(value) ? value : []; }
function json(value: any, fallback: any): any { return typeof value === 'string' ? JSON.parse(value) : value == null ? fallback : value; }
function timestamp(value: any): number {
  var result = typeof value === 'number' ? value : value instanceof Date ? value.getTime() : Date.parse(String(value));
  if (!Number.isSafeInteger(result) || result <= 0) throw new Error('Saved challenge completion timestamp unavailable');
  return result;
}

// Freeze identities while selected bank rows still exist. Both participants use
// this same content identity even if an author edits or deletes the source later.
export function freezeSavedChallengeQuestions(nk: nkruntime.Nakama, logger: nkruntime.Logger, questions: any[]): any[] {
  var state: any = { matchId: 'saved-challenge-freeze', progressionContext: {}, questions: questions, players: {} };
  freezeProgressionQuestions(state, nk, logger);
  if (!Array.isArray(state.progressionQuestionFacts) || state.progressionQuestionFacts.length !== questions.length) {
    throw new Error('Challenge question identities unavailable; retry creating the challenge');
  }
  return questions.map(function(question, index) { return { ...question, progressionFact: state.progressionQuestionFacts[index] }; });
}

// Called before either participant starts. Recovery never substitutes the current
// rollout, release, bank content or eligibility for these frozen facts.
export function freezeSavedChallengeAttemptProgression(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  userId: string, questions: any[]): { context: any; questionFacts: any[]; eligible: boolean } {
  var context = freezeProgressionContext(nk, logger);
  if (!context) return { context: null, questionFacts: [], eligible: false };
  if (questions.every(function(question) { return !!question.progressionFact; })) {
    return { context: context, questionFacts: questions.map(function(question) { return question.progressionFact; }),
      eligible: isProgressionEligible(nk, userId, context) };
  }
  var state: any = { matchId: 'saved-challenge-freeze', progressionContext: context,
    questions: questions, players: { [userId]: { oderId: userId, isBot: false } } };
  freezeProgressionQuestions(state, nk, logger);
  if (!Array.isArray(state.progressionQuestionFacts) || state.progressionQuestionFacts.length !== questions.length) {
    throw new Error('Progression question context unavailable; retry starting the challenge');
  }
  return { context: context, questionFacts: state.progressionQuestionFacts,
    eligible: state.progressionEligibility[userId] === true };
}

export function buildSavedChallengeProgressionSource(facts: any, nk: nkruntime.Nakama): any[] {
  var attempt = facts.attempt, challenge = facts.challenge;
  if (!attempt || attempt.status !== 'completed') return [];
  var context = json(attempt.progression_context, null);
  if (!context) return [];
  var questionFacts: any[] = json(attempt.progression_question_facts, []);
  if (questionFacts.length !== facts.questions.length) throw new Error('Frozen challenge progression facts unavailable');
  var answers: {[index: number]: any} = {};
  json(attempt.answers, []).forEach(function(answer: any) { answers[answer.questionIndex] = answer; });
  var source: any = { userId: attempt.user_id,
    logicalSourceId: 'saved-challenge:' + challenge.id + ':attempt:' + attempt.user_id,
    matchId: 'saved-challenge:' + challenge.id, sourceKind: 'match_completed',
    eligible: attempt.progression_eligible === true, epochId: context.epochId,
    rulesVersion: context.rulesVersion, catalogueVersion: context.catalogueVersion,
    completedAtMs: timestamp(attempt.completed_at), facts: {
      mode: 'friend_challenge', subtype: 'saved_challenge', challengeId: challenge.id,
      attemptId: 'saved-challenge:' + challenge.id + ':attempt:' + attempt.user_id,
      reason: 'completed', plannedQuestions: facts.questions.length, categoryKey: challenge.category_id,
      topicId: questionFacts.length ? questionFacts[0].topicId : null,
      // An own learning attempt has no competing live participation or winner.
      // Existing secondary caps and per-item cooldowns still apply in full.
      opponentId: null, opponentIsBot: false, opponentAnswered: 0, winnerId: null,
      tournamentId: null, tournamentMatchId: null, tournamentEligible: false,
      tournamentHumanParticipants: 0, tournamentReport: null, matchStartedAtMs: context.startedAtMs,
      questions: questionFacts.map(function(question: any, index: number) {
        var answer = answers[index], accepted = acceptedProgressionAnswer(answer);
        return { itemId: question.itemId, questionId: question.questionId, topicId: question.topicId,
          topicName: question.topicName, contentHash: question.contentHash, index: index,
          accepted: accepted, correct: accepted && answer.correct === true };
      }),
    } };
  source.sourceHash = nk.sha256Hash(JSON.stringify(source));
  return [source];
}

export function buildSavedChallengeArchives(challenge: any, attempts: any[], questions: any[]): any[] {
  if (challenge.status !== 'completed' || attempts.length !== 2 || attempts.some(function(attempt) { return attempt.status !== 'completed'; })) return [];
  var completedAt = timestamp(challenge.completed_at), players: {[userId: string]: any} = {};
  attempts.forEach(function(attempt) {
    var identity = json(attempt.user_id === challenge.creator_id ? challenge.creator_identity : challenge.recipient_identity, {});
    players[attempt.user_id] = { oderId: attempt.user_id, username: identity.displayName || identity.username || 'Player',
      score: Number(attempt.score) || 0, mmr: 0, answers: json(attempt.answers, []), isBot: false };
  });
  var first = players[challenge.creator_id], second = players[challenge.recipient_id];
  if (!first || !second) throw new Error('Saved challenge participant facts unavailable');
  var records = buildCompletedMatchArchive({ matchId: 'saved-challenge:' + challenge.id, category: challenge.category_id,
    phase: 'ended', isChallenge: true, players: players, questions: questions, questionsAsked: questions.length,
    revealedQuestionCount: questions.length, matchPacing: json(challenge.pacing, null),
    lastMatchEnd: { reason: 'completed', winnerId: first.score === second.score ? null : first.score > second.score ? first.oderId : second.oderId, mmrChanges: {} },
  }, completedAt);
  records.forEach(function(record) {
    record.summary.subtype = 'saved_challenge'; record.summary.challengeId = challenge.id;
    record.summary.topicName = challenge.topic_name; record.summary.ratingMode = 'learning';
    record.summary.mmrChange = 0; record.summary.newMmr = null;
    record.review.subtype = 'saved_challenge'; record.review.challengeId = challenge.id;
  });
  return records;
}

function persistOwnAttemptPerformance(nk: nkruntime.Nakama, logger: nkruntime.Logger, facts: any): void {
  var attempt = facts.attempt, answers: any[] = json(attempt.answers, []);
  var total = answers.length, time = answers.reduce(function(sum, answer) { return sum + (Number(answer.timeMs) || 0); }, 0);
  var peak = answers.reduce(function(value, answer) { return Math.max(value, Number(answer.streakAfter) || 0); }, 0);
  updatePlayerStats(nk,logger,attempt.user_id,Number(attempt.correct_count) || answers.filter(function(answer) { return answer.correct; }).length,
    total,total ? time / total : 0,Number(attempt.streak) || 0,false,false,
    'saved-challenge:' + facts.challenge.id + ':attempt:' + attempt.user_id,peak);
}

function persistComparisonProfiles(nk: nkruntime.Nakama, logger: nkruntime.Logger, archives: any[]): void {
  archives.forEach(function(record) {
    saveMatchHistory(nk,logger,record.userId,record.summary);
    if (record.result === 'win') applyStorageEffects(nk,[{ userId: record.userId, key: 'saved-challenge-result:' + record.matchId,
      reads: ['stats'], apply: function(values) {
        var stats = values.stats || {};
        stats.challengeWins = (stats.challengeWins || 0) + 1;
        if (record.summary.correctAnswers === record.summary.totalQuestions) stats.perfectGames = (stats.perfectGames || 0) + 1;
        return { values: { stats: stats }, receipt: { matchId: record.matchId } };
      } }]);
  });
}

function persistSavedQuestionExposure(nk: nkruntime.Nakama, event: any, facts: any): void {
  var payload = json(event.payload, {}), index = Number(payload.questionNumber) - 1;
  var policy = json(facts.challenge.selection_context, {}).policy;
  if (!policy || policy.version !== 2 || !Number.isInteger(index) || !facts.questions[index]
    || !Number.isSafeInteger(payload.shownAtMs)) throw new Error('Saved challenge exposure facts unavailable');
  persistQuestionExposure(nk,{ matchId: 'saved-challenge:' + facts.challenge.id + ':exposure:' + event.user_id + ':' + payload.questionNumber,
    category: facts.challenge.category_id, selectionPolicy: policy, questionsPerMatch: facts.questions.length,
    questions: facts.questions, players: { [event.user_id]: { isBot: false } },
    questionExposures: { [event.user_id]: { [index]: payload.shownAtMs } },
  },event.user_id);
}

export function recoverSavedChallengeEvents(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  limit = 20, deadlineMs = Date.now() + 15000): { processed: number; failed: number } {
  var result = { processed: 0, failed: 0 };
  for (var i = 0; i < Math.min(100, Math.max(1, limit)) && Date.now() + 300 < deadlineMs; i++) {
    var claim = nk.uuidv4();
    var events = rows(nk.sqlQuery(`WITH chosen AS(SELECT id FROM saved_challenge_events
      WHERE processed_at IS NULL AND next_attempt_at<=now() AND (claim_until IS NULL OR claim_until<=now())
      ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
      UPDATE saved_challenge_events e SET claim_id=$1,claim_until=now()+interval '2 minutes',attempts=e.attempts+1
      FROM chosen WHERE e.id=chosen.id RETURNING e.id,e.challenge_id,e.event_type,e.user_id,e.payload::text AS payload`, [claim]));
    if (!events.length) break;
    var event = events[0];
    try {
      var archives: any[] = [], sources: any[] = [];
      if (event.event_type === 'attempt_completed') {
        var ownFacts = loadSavedChallengeCompletionFacts(nk, event.challenge_id, event.user_id);
        if (!ownFacts) throw new Error('Completed own attempt facts unavailable');
        if (rows(nk.sqlQuery('SELECT id FROM users WHERE id=$1', [event.user_id])).length) {
          persistOwnAttemptPerformance(nk,logger,ownFacts);
          sources = buildSavedChallengeProgressionSource(ownFacts, nk);
        }
      } else if (event.event_type === 'completed') {
        var facts = loadSavedChallengeCompletionFacts(nk, event.challenge_id, event.user_id);
        if (!facts) throw new Error('Completed challenge facts unavailable');
        var attempts = rows(nk.sqlQuery(`SELECT user_id,status,score,answers::text AS answers FROM saved_challenge_attempts
          WHERE challenge_id=$1 ORDER BY user_id`, [event.challenge_id]));
        archives = buildSavedChallengeArchives(facts.challenge, attempts, facts.questions);
        if (!archives.length) throw new Error('Completed challenge comparison unavailable');
        var existing = rows(nk.sqlQuery('SELECT id FROM users WHERE id IN($1,$2)', [facts.challenge.creator_id,facts.challenge.recipient_id]));
        archives = archives.filter(function(record) { return existing.some(function(user) { return user.id === record.userId; }); });
        persistComparisonProfiles(nk,logger,archives);
      } else if (event.event_type === 'question_exposed') {
        if (rows(nk.sqlQuery('SELECT id FROM users WHERE id=$1',[event.user_id])).length) {
          var exposureFacts = loadSavedChallengeCompletionFacts(nk,event.challenge_id,null);
          if (!exposureFacts) throw new Error('Saved challenge exposure document unavailable');
          persistSavedQuestionExposure(nk,event,exposureFacts);
        }
      }
      var finished = rows(nk.sqlQuery('SELECT finish_saved_challenge_event($1::uuid,$2::uuid,$3::jsonb,$4::jsonb) AS finished',
        [event.id,claim,JSON.stringify(archives),JSON.stringify(sources)]));
      if (finished.length && finished[0].finished) result.processed++;
    } catch (_error) {
      result.failed++;
      // Error text can contain database connection details. Store a stable code.
      nk.sqlExec(`UPDATE saved_challenge_events SET claim_until=NULL,
        next_attempt_at=now()+least(3600,30*power(2,least(attempts-1,7)))::int*interval '1 second',last_error='event_processing_failed'
        WHERE id=$1 AND claim_id=$2 AND processed_at IS NULL`, [event.id,claim]);
      logger.warn('Saved challenge side effect queued for recovery');
    }
  }
  return result;
}

// The global progression runner scans its current epoch. Saved attempts retain
// their original ledger epoch and therefore need recovery after an epoch switch.
export function recoverRetiredSavedChallengeRewards(nk: nkruntime.Nakama, logger: nkruntime.Logger, deadlineMs: number): number {
  var pending = rows(nk.sqlQuery(`SELECT s.id FROM progression_sources s,progression_control c WHERE c.singleton
    AND s.epoch_id<>c.epoch_id AND s.source_kind='match_completed' AND s.facts->>'subtype'='saved_challenge'
    AND s.status='pending' AND s.next_attempt_at<=now() AND NOT EXISTS(SELECT 1 FROM progression_sources earlier
      WHERE earlier.epoch_id=s.epoch_id AND earlier.user_id=s.user_id AND earlier.sequence<s.sequence AND earlier.status IN('pending','review_required'))
    ORDER BY s.next_attempt_at,s.id LIMIT 10`));
  var processed = 0;
  for (var i = 0; i < pending.length && Date.now() + 500 < deadlineMs; i++) {
    try { var receipt = applyProgressionSource(nk,pending[i].id); if (receipt.status === 'applied' || receipt.status === 'ineligible') processed++; }
    catch (_) {
      nk.sqlExec(`UPDATE progression_sources SET attempts=attempts+1,next_attempt_at=now()+interval '1 hour',last_error='saved_epoch_application_failed'
        WHERE id=$1 AND status='pending'`,[pending[i].id]);
      logger.warn('Saved challenge reward awaits recovery in its frozen epoch');
    }
  }
  return processed;
}

export function savedChallengeQuietHoursEnd(prefs: any, now = new Date()): Date | null {
  if (!isWithinQuietHours(prefs, now)) return null;
  var end = normalizeQuietHour(prefs.quietHoursEnd);
  if (end === null) return null;
  var resume = new Date(now.getTime()); resume.setUTCHours(end, 0, 0, 0);
  if (resume.getTime() <= now.getTime()) resume.setUTCDate(resume.getUTCDate() + 1);
  return resume;
}

function notificationCopy(delivery: any, locale: string): any {
  var identity = json(delivery.actor_identity, {}), friend = identity.displayName || identity.username || 'Your friend';
  var topic = delivery.topic_name || delivery.category_id, kind = delivery.kind;
  var titles: any = locale === 'uz' ? { invitation: friend + 'dan saqlangan chaqiruv', reminder: 'Chaqiruv muddati tugayapti', completed: 'Chaqiruv natijalari tayyor' }
    : { invitation: 'Saved challenge from ' + friend, reminder: 'Your challenge expires soon', completed: 'Challenge results are ready' };
  var bodies: any = locale === 'uz' ? { invitation: topic + ' chaqiruvini 72 soat ichida boshlang.', reminder: friend + 'ning ' + topic + ' chaqiruvini muddati tugashidan oldin boshlang.', completed: topic + ' javoblaringizni ' + friend + ' bilan solishtiring.' }
    : { invitation: 'Play ' + topic + ' within 72 hours.', reminder: 'Start ' + friend + "’s " + topic + ' challenge before it expires.', completed: 'Compare your ' + topic + ' answers with ' + friend + '.' };
  return { title: titles[kind], body: bodies[kind], data: {
    type: 'saved_challenge_' + kind, challengeId: delivery.challenge_id,
    titleKey: 'savedChallenge.' + kind + 'Title', bodyKey: 'savedChallenge.' + kind + 'Body',
    friendName: friend, topicName: topic, actionUrl: '/challenges/' + delivery.challenge_id,
  } };
}

export function dispatchSavedChallengeNotifications(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  limit = 20, deadlineMs = Date.now() + 15000): { inbox: number; telegram: number; deferred: number; failed: number } {
  var result = { inbox: 0, telegram: 0, deferred: 0, failed: 0 };
  for (var i = 0; i < Math.min(100, Math.max(1, limit)) && Date.now() + 1000 < deadlineMs; i++) {
    var claim = nk.uuidv4();
    var deliveries = rows(nk.sqlQuery(`WITH chosen AS(SELECT id FROM saved_challenge_delivery_outbox WHERE next_attempt_at<=now()
      AND (claim_until IS NULL OR claim_until<=now()) AND (inbox_status='pending' OR realtime_status='pending' OR telegram_status='pending')
      ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED),claimed AS(
      UPDATE saved_challenge_delivery_outbox d SET claim_id=$1,claim_until=now()+interval '2 minutes'
      FROM chosen WHERE d.id=chosen.id RETURNING d.*)
      SELECT d.*,c.category_id,c.topic_name,CASE WHEN d.user_id=c.creator_id THEN c.recipient_identity ELSE c.creator_identity END::text AS actor_identity
      FROM claimed d JOIN saved_challenges c ON c.id=d.challenge_id`, [claim]));
    if (!deliveries.length) break;
    var delivery = deliveries[0];
    try {
      var copy = notificationCopy(delivery, getUserLocale(nk, delivery.user_id, false));
      var prepared = rows(nk.sqlQuery('SELECT prepare_saved_challenge_inbox($1,$2,$3,$4,$5::jsonb,$6) AS status',
        [delivery.id,claim,copy.title,copy.body,JSON.stringify(copy.data),copy.data.actionUrl]));
      if (!prepared.length || prepared[0].status !== 'sent') {
        nk.sqlExec('UPDATE saved_challenge_delivery_outbox SET claim_until=NULL WHERE id=$1 AND claim_id=$2', [delivery.id,claim]);
        continue;
      }
      if (delivery.inbox_status === 'pending') result.inbox++;
      var prefs = getUserNotificationPreferences(nk, delivery.user_id);
      var quietEnd = savedChallengeQuietHoursEnd(prefs);
      if (quietEnd && prefs.pushNotifications !== false && prefs.challengeNotification !== false) {
        nk.sqlExec(`UPDATE saved_challenge_delivery_outbox SET next_attempt_at=$3::timestamptz,claim_until=NULL WHERE id=$1 AND claim_id=$2`,
          [delivery.id,claim,quietEnd.toISOString()]);
        result.deferred++;continue;
      }
      if (prefs.pushNotifications === false || prefs.challengeNotification === false) {
        nk.sqlExec(`UPDATE saved_challenge_delivery_outbox SET realtime_status='skipped',telegram_status=CASE WHEN telegram_status='pending' THEN 'skipped' ELSE telegram_status END,claim_until=NULL WHERE id=$1 AND claim_id=$2`, [delivery.id,claim]);
        continue;
      }
      // Realtime is a hint for the durable inbox. Claim before sending prevents
      // duplicate hints after a response failure; inbox receipt remains available.
      var realtime = rows(nk.sqlQuery(`UPDATE saved_challenge_delivery_outbox SET realtime_status='sent' WHERE id=$1 AND claim_id=$2
        AND claim_until>now() AND realtime_status='pending' AND saved_challenge_delivery_allowed(id,true) RETURNING id`, [delivery.id,claim]));
      if (realtime.length) {
        try { nk.notificationSend(delivery.user_id,copy.title,copy.data,145,undefined,false); }
        catch (_) { logger.debug('Saved challenge inbox committed; realtime hint unavailable'); }
      }
      if (delivery.telegram_status === 'pending') {
        if (prefs.telegramSnoozedUntil > Date.now() || !getUserTelegramId(nk, delivery.user_id)) {
          nk.sqlExec(`UPDATE saved_challenge_delivery_outbox SET telegram_status='skipped' WHERE id=$1 AND claim_id=$2 AND telegram_status='pending'`, [delivery.id,claim]);
        } else if (Date.now() + 11000 < deadlineMs) {
          var externalClaim = nk.uuidv4();
          // Telegram has no idempotency key. Ambiguous requests remain uncertain;
          // only a confirmed 429 is safe to retry automatically.
          var external = rows(nk.sqlQuery(`UPDATE saved_challenge_delivery_outbox SET telegram_status='uncertain',telegram_claim=$3,attempts=attempts+1,
            last_error='telegram_outcome_uncertain' WHERE id=$1 AND claim_id=$2 AND claim_until>now() AND telegram_status='pending'
            AND saved_challenge_delivery_allowed(id,true) RETURNING id`, [delivery.id,claim,externalClaim]));
          if (external.length) {
            var outcome: TelegramDeliveryResult = { status: 'uncertain' };
            var botLocale = getUserLocale(nk, delivery.user_id);
            var botCopy = notificationCopy(delivery, botLocale);
            var sent = sendPushNotification(nk,logger,delivery.user_id,botCopy.title,botCopy.body,false,'challengeNotification',
              savedChallengeDeepLinkPayload(delivery.challenge_id),botLocale,function(value) { outcome = value; });
            var status = sent ? 'sent' : outcome.status === 'retry' ? 'pending' : outcome.status === 'rejected' ? 'skipped' : 'uncertain';
            nk.sqlExec(`UPDATE saved_challenge_delivery_outbox SET telegram_status=CASE WHEN $4='pending' AND attempts>=5 THEN 'failed' ELSE $4 END,
              next_attempt_at=now()+$5::int*interval '1 second',last_error=CASE WHEN $4='sent' THEN NULL ELSE $6 END
              WHERE id=$1 AND claim_id=$2 AND telegram_claim=$3 AND telegram_status='uncertain'`,
              [delivery.id,claim,externalClaim,status,Math.min(86400,Math.max(1,outcome.retryAfterSeconds || 30)),
                outcome.status === 'retry' ? 'telegram_rate_limited' : outcome.status === 'rejected' ? 'telegram_rejected' : 'telegram_outcome_uncertain']);
            if (sent) result.telegram++;
          }
        } else {
          nk.sqlExec(`UPDATE saved_challenge_delivery_outbox SET next_attempt_at=now()+interval '5 seconds' WHERE id=$1 AND claim_id=$2`, [delivery.id,claim]);
        }
      }
      nk.sqlExec(`UPDATE saved_challenge_delivery_outbox SET claim_until=NULL,updated_at=now() WHERE id=$1 AND claim_id=$2`, [delivery.id,claim]);
    } catch (_error) {
      result.failed++;
      nk.sqlExec(`UPDATE saved_challenge_delivery_outbox SET processing_failures=processing_failures+1,
        next_attempt_at=now()+least(3600,30*power(2,least(processing_failures,7)))::int*interval '1 second',claim_until=NULL,
        last_error='delivery_processing_failed' WHERE id=$1 AND claim_id=$2`, [delivery.id,claim]);
      logger.warn('Saved challenge notification queued for recovery');
    }
  }
  return result;
}

export function rpcRunSavedChallengeCron(ctx: nkruntime.Context, logger: nkruntime.Logger,
  nk: nkruntime.Nakama, _payload: string): string {
  requireServiceRpcAuth(ctx);
  var deadline = Date.now() + 13000;
  var maintained = maintainSavedChallenges(nk, logger, 100, deadline);
  var events = recoverSavedChallengeEvents(nk, logger, 30, deadline);
  var retiredRewards = recoverRetiredSavedChallengeRewards(nk,logger,deadline);
  var reminders = rows(nk.sqlQuery('SELECT enqueue_saved_challenge_reminders(100) AS count'));
  var delivery = dispatchSavedChallengeNotifications(nk, logger, 20, deadline);
  return JSON.stringify({ maintained: maintained, events: events, retiredRewards: retiredRewards, reminders: reminders.length ? Number(reminders[0].count) : 0, delivery: delivery });
}
