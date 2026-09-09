import { RuntimeLeaseLock, tryAcquireRuntimeLock, releaseRuntimeLock } from '../main/runtime-locks';
import { getPlayerGameStateFeatures } from './helpers';
import { shouldSendRealtimeNotification } from './notifications';

// CHALLENGE SYSTEM RPCs
// ============================================================================

export function rpcAcceptChallenge(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  var lock: RuntimeLeaseLock | null = null;
  var createdMatchId: string | null = null;
  var accepted = false;

  try {
    var request = JSON.parse(payload || '{}');
    var challengeId = request.challengeId;

    if (!challengeId) {
      throw new Error('challengeId is required');
    }

    lock = tryAcquireRuntimeLock(nk, logger, 'challenge_mutation:' + challengeId, 60000);
    if (!lock) throw new Error('Challenge update is in progress. Please retry shortly');

    // Both accept and decline share this lease, including runtime creation.
    var result = nk.sqlQuery(
      `SELECT id, challenger_id, challenged_id, category, expires_at <= NOW() AS expired, status, match_id
       FROM pending_challenges
       WHERE id = $1`,
      [challengeId]
    );
    var rows = Array.isArray(result) ? result : [];

    if (rows.length === 0) {
      throw new Error('Challenge not found');
    }

    var challenge = rows[0];

    if (challenge.challenged_id !== ctx.userId) {
      throw new Error('This challenge is not for you');
    }

    if (challenge.status !== 'pending') {
      if (challenge.status === 'accepted' && challenge.match_id) {
        var existingMatchId = String(challenge.match_id);
        if (existingMatchId.indexOf('.') === -1) {
          existingMatchId = existingMatchId + '.nakama';
        }
        return JSON.stringify({
          success: true,
          matchId: existingMatchId,
          challengeId: challengeId,
          alreadyAccepted: true,
        });
      }
      if (challenge.status === 'expired') {
        throw new Error('Challenge has expired');
      }
      if (challenge.status === 'declined') {
        throw new Error('Challenge was declined');
      }
      if (challenge.status === 'auto_declined') {
        throw new Error('Challenge was auto-declined');
      }
      if (challenge.status === 'expired_challenger_busy') {
        throw new Error('Challenger is currently in another match');
      }
      throw new Error('Challenge is no longer pending');
    }

    if (challenge.expired) {
      nk.sqlExec(
        `UPDATE pending_challenges
         SET status = 'expired'
         WHERE id = $1 AND status = 'pending'`,
        [challengeId]
      );
      throw new Error('Challenge has expired');
    }

    // Safety Check: Check if acceptor is busy (in a game)
    var acceptorState = getPlayerGameStateFeatures(nk, ctx.userId);
    if (acceptorState && !['idle', 'selecting', 'ended'].includes(acceptorState)) {
      // Keep the challenge pending so the user can retry after they finish the match.
      logger.info('Challenge ' + challengeId + ' not accepted - acceptor busy (state: ' + acceptorState + ')');
      return JSON.stringify({ success: false, reason: 'auto_declined_busy' });
    }

    // Safety Check: Check if challenger is still online (check their session or recent activity)
    // Note: We check if challenger has an active game state which indicates they're online
    var challengerState = getPlayerGameStateFeatures(nk, challenge.challenger_id);
    // If challenger is in a game already, they can't join this challenge match
    if (challengerState && !['idle', 'selecting', 'ended'].includes(challengerState)) {
      nk.sqlExec(
        `UPDATE pending_challenges SET status = 'expired_challenger_busy' WHERE id = $1 AND status = 'pending'`,
        [challengeId]
      );
      throw new Error('Challenger is currently in another match');
    }

    // Create a match for the two players
    var matchId = nk.matchCreate('quiz_match', {
      category: challenge.category || 'general',
      isChallenge: 'true',
      player1: challenge.challenger_id,
      player2: challenge.challenged_id,
    });

    // Extract UUID from matchId (format is "uuid.nakama")
    // Database column is UUID type, so we need just the UUID part
    createdMatchId = matchId;
    var matchIdUuid = matchId.split('.')[0];

    var updateResult = nk.sqlQuery(`WITH accepted AS (
      UPDATE pending_challenges SET status = 'accepted', match_id = $1
      WHERE id = $2 AND challenged_id = $3 AND status = 'pending' AND expires_at > NOW()
        AND EXISTS (SELECT 1 FROM runtime_locks WHERE lock_key = $4 AND owner = $5 AND expires_at > NOW())
      RETURNING id
    ), marked AS (
      UPDATE notifications SET is_read = true, read_at = NOW()
      WHERE user_id = $3 AND type = 'friend_challenge' AND data::jsonb->>'challengeId' = $2::text
        AND EXISTS (SELECT 1 FROM accepted) RETURNING id
    ) SELECT id FROM accepted`, [matchIdUuid, challengeId, ctx.userId, lock.key, lock.owner]);
    if (!Array.isArray(updateResult) || !updateResult.length) throw new Error('Challenge is no longer pending');
    accepted = true;

    try {
      // Send notification to challenger
      if (shouldSendRealtimeNotification(nk, challenge.challenger_id, 'challenge_accepted')) {
        nk.notificationSend(
          challenge.challenger_id,
          'Challenge Accepted!',
          {
            type: 'challenge_accepted',
            title: 'Challenge Accepted!',
            body: 'Your challenge was accepted. Get ready to play.',
            challengeId: challengeId,
            matchId: matchId,
            acceptedBy: ctx.userId,
            inbox: false,
          },
          101, // Code for challenge accepted
          ctx.userId,
          true
        );
      }

    } catch (notificationError) {
      logger.warn('Challenge accepted but realtime notification failed: ' + notificationError);
    }

    logger.info('Challenge ' + challengeId + ' accepted, match created: ' + matchId);

    return JSON.stringify({
      success: true,
      matchId: matchId,
      challengeId: challengeId,
    });
  } catch (error) {
    logger.error('Error accepting challenge: ' + error);
    throw error;
  } finally {
    if (createdMatchId && !accepted) {
      try { nk.matchSignal(createdMatchId, 'discard_unjoined_challenge'); }
      catch (cleanupError) { logger.warn('Could not discard unused challenge runtime: ' + cleanupError); }
    }
    releaseRuntimeLock(nk, logger, lock);
  }
}

export function rpcDeclineChallenge(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  if (!ctx.userId) {
    throw new Error('Authentication required');
  }

  var lock: RuntimeLeaseLock | null = null;
  try {
    var request = JSON.parse(payload || '{}');
    var challengeId = request.challengeId;

    if (!challengeId) {
      throw new Error('challengeId is required');
    }

    lock = tryAcquireRuntimeLock(nk, logger, 'challenge_mutation:' + challengeId, 60000);
    if (!lock) throw new Error('Challenge update is in progress. Please retry shortly');

    // Get the challenge
    var result = nk.sqlQuery(
      `SELECT id, challenger_id, challenged_id, status
       FROM pending_challenges WHERE id = $1`,
      [challengeId]
    );
    var rows = Array.isArray(result) ? result : [];

    if (rows.length === 0) {
      throw new Error('Challenge not found');
    }

    var challenge = rows[0];

    if (challenge.challenged_id !== ctx.userId) {
      throw new Error('This challenge is not for you');
    }

    if (challenge.status !== 'pending') {
      if (challenge.status === 'accepted') {
        throw new Error('Challenge was already accepted');
      }
      if (challenge.status === 'expired') {
        throw new Error('Challenge has expired');
      }
      if (challenge.status === 'declined') {
        throw new Error('Challenge was already declined');
      }
      if (challenge.status === 'auto_declined') {
        throw new Error('Challenge was already auto-declined');
      }
      if (challenge.status === 'expired_challenger_busy') {
        throw new Error('Challenger is currently in another match');
      }
      throw new Error('Challenge is no longer pending');
    }

    var declineResult = nk.sqlQuery(`WITH declined AS (
      UPDATE pending_challenges SET status = 'declined'
      WHERE id = $1 AND challenged_id = $2 AND status = 'pending'
        AND EXISTS (SELECT 1 FROM runtime_locks WHERE lock_key = $3 AND owner = $4 AND expires_at > NOW())
      RETURNING challenger_id
    ), marked AS (
      UPDATE notifications SET is_read = true, read_at = NOW()
      WHERE user_id = $2 AND type = 'friend_challenge' AND data::jsonb->>'challengeId' = $1::text
        AND EXISTS (SELECT 1 FROM declined) RETURNING id
    ) SELECT challenger_id FROM declined`, [challengeId, ctx.userId, lock.key, lock.owner]);
    var declineRows = Array.isArray(declineResult) ? declineResult : [];
    if (!declineRows.length) throw new Error('Challenge is no longer pending');
    var challengerId = declineRows[0].challenger_id;

    try {
      // Send notification to challenger
      if (challengerId && shouldSendRealtimeNotification(nk, challengerId, 'challenge_declined')) {
        nk.notificationSend(
          challengerId,
          'Challenge Declined',
          {
            type: 'challenge_declined',
            title: 'Challenge Declined',
            body: 'Your challenge was declined.',
            challengeId: challengeId,
            declinedBy: ctx.userId,
            inbox: false,
          },
          102, // Code for challenge declined
          ctx.userId,
          true
        );
      }

    } catch (notificationError) {
      logger.warn('Challenge declined but realtime notification failed: ' + notificationError);
    }

    logger.info('Challenge ' + challengeId + ' declined by ' + ctx.userId);

    return JSON.stringify({
      success: true,
      challengeId: challengeId,
    });
  } catch (error) {
    logger.error('Error declining challenge: ' + error);
    throw error;
  } finally {
    releaseRuntimeLock(nk, logger, lock);
  }
}

// ============================================================================
