import { buildCompletedMatchArchive } from '../match-review';
import { isReportableMatchOutcome } from '../match-outcome';
import { applyProgressionSource, captureProgressionSources, getProgressionConfig, isProgressionEligible } from './service';

function rows(value: any): any[] { return Array.isArray(value) ? value : []; }
function text(value: any): string { return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''; }

export function rewardItemFingerprint(question: any, nk: nkruntime.Nakama): string {
  var options = (question.options || []).map(text);
  return nk.sha256Hash(JSON.stringify({
    text: text(question.questionText || question.question_text),
    passage: text(question.passageText || question.passage_text),
    type: question.questionType || question.question_type || 'mcq',
    options: options.slice().sort(), answer: options[question.correctIndex],
    // Keep historical text-only hashes identical. Existing item IDs remain
    // stable; newly authored image questions include their immutable asset.
    ...(question.image && question.image.id ? { image: question.image.id, imageAlt: text(question.image.alt) } : {}),
  }));
}

export function freezeProgressionContext(nk: nkruntime.Nakama, logger: nkruntime.Logger,
  tournamentMatchId?: string | null): any {
  try {
    var config = getProgressionConfig(nk);
    if (!config || !config.captureEnabled || (config.startsAt && Date.parse(config.startsAt) > Date.now())) return null;
    var context: any = JSON.parse(JSON.stringify(config));
    context.startedAtMs = Date.now();
    if (tournamentMatchId) {
      var match = rows(nk.sqlQuery(`SELECT tm.series_game_count,t.progression_eligible,
        (SELECT COUNT(*)::int FROM tournament_participants p WHERE p.tournament_id=t.id
          AND COALESCE(p.is_bot,false)=false AND NOT p.withdrawn_before_draw AND p.checked_in_at IS NOT NULL) AS human_count
        FROM tournament_matches tm JOIN tournaments t ON t.id=tm.tournament_id WHERE tm.id=$1`, [tournamentMatchId]));
      if (!match.length) throw new Error('Tournament progression context unavailable');
      context.tournamentGameOrdinal = Number(match[0].series_game_count || 0) + 1;
      context.tournamentEligible = match[0].progression_eligible === true;
      context.tournamentHumanParticipants = Number(match[0].human_count || 0);
    }
    return context;
  } catch (error) {
    logger.warn('Progression context unavailable at match creation: ' + error);
    throw new Error('Progression configuration unavailable; retry match creation');
  }
}

// Resolve only the current game's selected questions. This never audits, cleans,
// re-seeds or backfills the existing question bank.
export function freezeProgressionQuestions(state: any, nk: nkruntime.Nakama, logger: nkruntime.Logger): void {
  if (!state.progressionContext) return;
  var existing: any[] = Array.isArray(state.progressionQuestionFacts) ? state.progressionQuestionFacts : [];
  var allSelected: any[] = state.questions || [];
  if (existing.length === allSelected.length && Array.isArray(state.progressionQuestionFacts)) return;
  try {
    if (existing.length > allSelected.length || existing.some(function(fact, index) {
      return fact.index !== index || fact.questionId !== allSelected[index].id;
    })) throw new Error('Frozen progression question identities changed');
    state.progressionEligibility = state.progressionEligibility || {};
    Object.keys(state.players || {}).forEach(function(userId) {
      if (!state.players[userId].isBot && state.progressionEligibility[userId] === undefined) {
        state.progressionEligibility[userId] = isProgressionEligible(nk, userId, state.progressionContext);
      }
    });
    var selected = allSelected.slice(existing.length);
    if (!selected.length) { state.progressionQuestionFacts = existing; return; }
    var input = selected.map(function(question) {
      return { questionId: question.id, hash: rewardItemFingerprint(question, nk) };
    });
    var serializedInput = JSON.stringify(input);
    // Most games reuse questions whose durable identity and alias are already
    // settled. Reading those rows avoids rewriting the same question/alias rows
    // and serializing concurrent match starts on their row locks.
    var settled = rows(nk.sqlQuery(`WITH input AS MATERIALIZED (
      SELECT DISTINCT ON ("questionId") "questionId",hash FROM jsonb_to_recordset($1::jsonb)
        AS x("questionId" uuid,hash text)
    ) SELECT q.id::text AS id,q.progression_item_id AS item_id,p.id::text AS topic_id,p.name
      FROM input i JOIN questions q ON q.id=i."questionId"
      JOIN progression_item_aliases a ON a.question_id=q.id
      JOIN progression_topic_identity p ON p.category_id=q.category_id
        OR (q.category_id IS NULL AND p.category_key=q.category AND NOT p.archived)
      WHERE q.progression_item_id IS NOT NULL
        AND a.item_id=q.progression_item_id AND a.content_hash=i.hash`, [serializedInput]));
    var settledIds: {[id: string]: boolean} = {};
    settled.forEach(function(row) { settledIds[row.id] = true; });
    var allSettled = settled.length === input.length && input.every(function(item) { return !!settledIds[item.questionId]; });
    // The write path remains authoritative for new, changed, or concurrently
    // initializing content. It assigns the stable item ID and refreshes aliases
    // in one statement before returning the identities used by this match.
    var result = allSettled ? settled : rows(nk.sqlQuery(`WITH input AS MATERIALIZED (
      SELECT DISTINCT ON ("questionId") "questionId",hash FROM jsonb_to_recordset($1::jsonb)
        AS x("questionId" uuid,hash text)
    ), assigned AS (
      UPDATE questions q SET progression_item_id=COALESCE(q.progression_item_id,i.hash)
      FROM input i WHERE q.id=i."questionId"
      RETURNING q.id,q.progression_item_id,q.category_id,q.category
    ), aliases AS (
      INSERT INTO progression_item_aliases(question_id,item_id,content_hash,updated_at)
      SELECT a.id,a.progression_item_id,i.hash,NOW() FROM assigned a JOIN input i ON i."questionId"=a.id
      ON CONFLICT(question_id) DO UPDATE SET item_id=EXCLUDED.item_id,content_hash=EXCLUDED.content_hash,updated_at=NOW()
    ) SELECT a.id::text,a.progression_item_id AS item_id,p.id::text AS topic_id,p.name
      FROM assigned a JOIN progression_topic_identity p ON p.category_id=a.category_id
        OR (a.category_id IS NULL AND p.category_key=a.category AND NOT p.archived)`, [serializedInput]));
    var byId: {[id: string]: any} = {};
    result.forEach(function(row) { byId[row.id] = row; });
    var appended = selected.map(function(question, index) {
      var item = byId[question.id];
      if (!item || !item.topic_id || !item.item_id) throw new Error('Progression question identity unavailable');
      return { questionId: question.id, itemId: item.item_id, topicId: item.topic_id,
        topicName: item.name, contentHash: input[index].hash, index: existing.length + index };
    });
    state.progressionQuestionFacts = existing.concat(appended);
  } catch (error) {
    // Do not rewrite an earlier block's frozen hashes if resolving a later
    // overtime block temporarily fails. Completion retries only the suffix.
    state.progressionQuestionFacts = existing.length ? existing : null;
    logger.warn('Progression question context pending for ' + state.matchId + ': ' + error);
  }
}

export function acceptedProgressionAnswer(answer: any): boolean {
  return !!answer && !answer.flagged && answer.timeout !== true
    && Number.isInteger(answer.answerIndex) && answer.answerIndex >= 0;
}

function tournamentReport(state: any, outcome: any, players: any[]): any {
  if (!state.isTournament || !state.tournamentMatchId || !isReportableMatchOutcome(outcome.reason)) return null;
  function score(userId: string, bot: boolean, fallback: number): number {
    var player = state.players[userId] || (bot ? players.find(function(p) { return p.isBot; }) : players[fallback]);
    return player ? Number(player.score) || 0 : 0;
  }
  var winner = state.players[outcome.winnerId];
  var winnerSlot = !winner ? null : winner.isBot
    ? (state.tournamentPlayer1IsBot ? 1 : 2)
    : winner.oderId === state.tournamentPlayer1UserId ? 1 : 2;
  return { winnerSlot: winnerSlot, runtimeId: state.matchId, winnerId: winner && winner.isBot ? null : outcome.winnerId || null,
    player1Score: score(state.tournamentPlayer1UserId, !!state.tournamentPlayer1IsBot, 0),
    player2Score: score(state.tournamentPlayer2UserId, !!state.tournamentPlayer2IsBot, 1),
    ordinal: state.progressionContext.tournamentGameOrdinal };
}

export function buildProgressionSources(state: any, outcome: any, nk: nkruntime.Nakama): any[] {
  var config = state.progressionContext;
  if (!config || !state.matchId) return [];
  if (!Array.isArray(state.progressionQuestionFacts)
    || state.progressionQuestionFacts.length !== (state.questions || []).length) throw new Error('Progression question context pending');
  var players: any[] = Object.keys(state.players || {}).map(function(id) { return state.players[id]; });
  var completedAt = state.progressionCompletedAtMs || state.completedAtMs || Date.now();
  state.progressionCompletedAtMs = completedAt;
  var logicalId = state.matchId;
  var alreadyCaptured: string[] = [];
  if (state.isTournament && state.tournamentMatchId) {
    // A cancelled runtime and its replacement share an ordinal. A retry of
    // the same runtime always has its original, durable Nakama match ID.
    var gameId = 'tournament:' + state.tournamentMatchId + ':game:' + config.tournamentGameOrdinal;
    logicalId = gameId + ':attempt:' + nk.sha256Hash(state.matchId);
    if (state.recoveringCompletion) {
      // A pre-upgrade worker may already have captured this exact attempt
      // under the ordinal-only key. Finish its archive without issuing a
      // second reward or rewriting any historical immutable facts.
      alreadyCaptured = rows(nk.sqlQuery(`SELECT user_id FROM progression_sources
        WHERE epoch_id=$1 AND source_kind='match_completed' AND match_id=$2
          AND logical_source_id=$3 AND user_id=ANY($4::uuid[])`,
        [config.epochId, state.matchId, gameId, players.filter(function(p) { return !p.isBot; })
          .map(function(p) { return p.oderId; })])).map(function(row) { return row.user_id; });
    }
  }
  return players.filter(function(player) {
    return !player.isBot && alreadyCaptured.indexOf(player.oderId) < 0;
  }).map(function(player) {
    var opponent = players.find(function(other) { return other.oderId !== player.oderId; });
    var answers: {[index: number]: any} = {};
    (player.answers || []).forEach(function(answer: any) {
      if (answers[answer.questionIndex] === undefined) answers[answer.questionIndex] = answer;
    });
    var mode = state.isTournament ? 'tournament' : state.practiceMode ? 'practice'
      : state.isChallenge ? 'challenge' : state.botMatch ? 'bot' : 'ranked';
    var questions = state.progressionQuestionFacts.map(function(question: any) {
      var answer = answers[question.index], accepted = acceptedProgressionAnswer(answer);
      return { itemId: question.itemId, questionId: question.questionId, topicId: question.topicId,
        topicName: question.topicName, contentHash: question.contentHash,
        correct: accepted && answer.correct === true, accepted: accepted, index: question.index };
    });
    var source: any = { userId: player.oderId, logicalSourceId: logicalId, matchId: state.matchId,
      eligible: state.progressionEligibility && state.progressionEligibility[player.oderId] !== undefined
        ? state.progressionEligibility[player.oderId] : isProgressionEligible(nk, player.oderId, config),
      sourceKind: 'match_completed', epochId: config.epochId, rulesVersion: config.rulesVersion,
      catalogueVersion: config.catalogueVersion, completedAtMs: completedAt,
      // A fully played tied game completed normally for XP; the fixture's next
      // game is a separate bracket concern, not a cancelled learning session.
      facts: { mode: mode, reason: outcome.reason === 'tiebreak_required' ? 'completed' : outcome.reason || 'completed',
        ...(outcome.reason === 'tiebreak_required' ? { tournamentTiebreakRequired: true } : {}),
        topicId: questions.length ? questions[0].topicId : null, categoryKey: state.category,
        opponentId: opponent && !opponent.isBot ? opponent.oderId : null,
        opponentIsBot: !!(opponent && opponent.isBot), winnerId: outcome.winnerId || null,
        plannedQuestions: (state.questions || []).length || state.questionsPerMatch || 0,
        opponentAnswered: opponent ? (opponent.answers || []).filter(acceptedProgressionAnswer).length : 0,
        questions: questions, tournamentId: state.tournamentId || null,
        tournamentMatchId: state.tournamentMatchId || null,
        tournamentEligible: config.tournamentEligible === true,
        tournamentHumanParticipants: config.tournamentHumanParticipants || 0,
        tournamentReport: tournamentReport(state, outcome, players),
        matchStartedAtMs: config.startedAtMs,
      } };
    source.sourceHash = nk.sha256Hash(JSON.stringify(source));
    return source;
  });
}

export function prepareProgressionCompletion(state: any, outcome: any, nk: nkruntime.Nakama,
  logger: nkruntime.Logger): void {
  if (!state.progressionContext || state.progressionSources) return;
  // The reward clock is an authoritative completion fact, including failed first captures.
  if (!state.progressionCompletedAtMs) state.progressionCompletedAtMs = state.completedAtMs || Date.now();
  freezeProgressionQuestions(state, nk, logger);
  try {
    state.progressionSources = buildProgressionSources(state, outcome, nk);
    var temporary = Object.assign({}, state, { lastMatchEnd: outcome, phase: 'ended' });
    var archives = buildCompletedMatchArchive(temporary, state.progressionCompletedAtMs);
    archives.forEach(function(record: any) {
      record.review.progressionProvisional = true;
      record.summary.ratingPending = true;
      record.summary.mmrChange = null;
      record.summary.newMmr = null;
    });
    state.progressionCaptured = captureProgressionSources(nk, archives, state.progressionSources);
  } catch (error) {
    logger.warn('Progression completion capture pending for ' + state.matchId + ': ' + error);
  }
}

export function persistProgressionArchive(state: any, archives: any[], nk: nkruntime.Nakama,
  logger: nkruntime.Logger): boolean {
  if (!state.progressionContext) return false;
  if (!state.progressionSources) {
    freezeProgressionQuestions(state, nk, logger);
    state.progressionSources = buildProgressionSources(state, state.lastMatchEnd, nk);
  }
  state.progressionCaptured = captureProgressionSources(nk, archives, state.progressionSources);
  // The source is durable now. Larger games go through the independent recovery
  // runner so their accounting work does not hold up the real-time match loop.
  if ((state.questions || []).length <= 30) {
    var started = Date.now();
    var deliveryConfig = getProgressionConfig(nk);
    for (var source of state.progressionCaptured) {
      if (Date.now() - started > 100) break;
      try {
        var receipt: any = applyProgressionSource(nk, source.sourceId);
        if (deliveryConfig && deliveryConfig.notificationsEnabled
          && (receipt.status === 'applied' || receipt.status === 'ineligible')) {
          try { nk.notificationSend(source.userId, 'Progression changed',
            { type: 'progression_changed', revision: receipt.revision, sourceId: source.sourceId }, 130, undefined, false); }
          catch (_) { /* Durable outbox delivers another hint after a lost socket. */ }
        }
      } catch (error) { logger.warn('Progression award queued for ' + source.sourceId + ': ' + error); }
    }
  }
  return true;
}

export function captureTournamentProgression(nk: nkruntime.Nakama, logger: nkruntime.Logger, tournamentId: string): boolean {
  try {
    var config = getProgressionConfig(nk);
    if (!config || !config.captureEnabled) return true;
    var events = rows(nk.sqlQuery(`SELECT t.id,t.winner_id,
      (extract(epoch FROM t.completed_at)*1000)::bigint AS completed_at_ms,t.progression_eligible,
      (SELECT COUNT(*)::int FROM tournament_participants p WHERE p.tournament_id=t.id
        AND NOT COALESCE(p.is_bot,false) AND NOT p.withdrawn_before_draw AND p.checked_in_at IS NOT NULL) AS humans,
      EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=t.id AND p.is_bot=true) AS bots,
      s.user_id,(array_agg(s.epoch_id ORDER BY s.sequence))[1] AS epoch_id,
      bool_or(EXISTS(SELECT 1 FROM progression_accounts a WHERE a.epoch_id=s.epoch_id
        AND a.user_id=s.user_id AND a.enrolled)) AS enrolled,
      (array_agg(s.rules_version ORDER BY s.sequence))[1] AS rules_version,
      (array_agg(s.catalogue_version ORDER BY s.sequence))[1] AS catalogue_version,
      COUNT(*) FILTER(WHERE s.status='applied' AND NOT s.invalidated
        AND s.facts->>'opponentIsBot'='false' AND s.facts->>'reason'='completed'
        AND s.evidence->>'achievementMatch'='true') AS human_games
      FROM tournaments t JOIN progression_sources s ON s.facts->>'tournamentId'=t.id::text
        AND s.source_kind='match_completed'
      WHERE t.id=$1 AND t.status='completed'
        AND NOT EXISTS(SELECT 1 FROM tournament_operations o WHERE o.tournament_id=t.id AND o.enabled AND(o.publication_version>1 OR(o.publication_version>0 AND o.publication_state<>'published')))
      GROUP BY t.id,s.user_id
      HAVING COUNT(*) FILTER(WHERE s.status IN ('pending','review_required'))=0`, [tournamentId]));
    var sources = events.map(function(event) {
      var source: any = { userId: event.user_id, eligible: event.enrolled === true, sourceKind: 'tournament_completed',
        logicalSourceId: 'tournament:' + tournamentId, matchId: null, epochId: event.epoch_id,
        rulesVersion: event.rules_version, catalogueVersion: event.catalogue_version,
        completedAtMs: Number(event.completed_at_ms), facts: {
          mode: 'tournament', reason: 'tournament_completed', questions: [], plannedQuestions: 0,
          tournamentId: tournamentId, tournamentEligible: event.progression_eligible === true,
          tournamentChampion: event.winner_id === event.user_id, tournamentHumanGames: Number(event.human_games),
          tournamentHumanParticipants: Number(event.humans), tournamentBotInfluenced: event.bots === true,
        } };
      source.sourceHash = nk.sha256Hash(JSON.stringify(source));
      return source;
    });
    if (sources.length) captureProgressionSources(nk, [], sources);
    var waiting = rows(nk.sqlQuery(`SELECT 1 FROM progression_sources WHERE source_kind='match_completed'
      AND facts->>'tournamentId'=$1 AND status IN ('pending','review_required') LIMIT 1`, [tournamentId]));
    return waiting.length === 0;
  } catch (error) { logger.warn('Tournament progression capture pending for ' + tournamentId + ': ' + error); return false; }
}
