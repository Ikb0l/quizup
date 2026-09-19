import { clearPlayerGameState, setPlayerGameState } from '../main/friends';
import { assertPlayerProvisioningReady } from '../main/auth-telegram';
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

  assertPlayerProvisioningReady(nk, ctx.userId);
  var lock: RuntimeLeaseLock | null = null;
  var createdMatchId: string | null = null;
  var accepted = false;
  var acceptanceAttempted = false;
  var claimedPlayers: string[] = [];
  var activeChallengeId: string | null = null;

  try {
    var request = JSON.parse(payload || '{}');
    var challengeId = request.challengeId;
    activeChallengeId = challengeId || null;

    if (!challengeId) {
      throw new Error('challengeId is required');
    }

    lock = tryAcquireRuntimeLock(nk, logger, 'challenge_mutation:' + challengeId, 60000);
    if (!lock) throw new Error('Challenge update is in progress. Please retry shortly');

    // Both accept and decline share this lease, including runtime creation.
    var result = nk.sqlQuery(
      `SELECT id, challenger_id, challenged_id, category, expires_at <= NOW() AS expired, status, match_id, runtime_match_id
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
        var existingMatchId = challenge.runtime_match_id;
        if (!existingMatchId || !nk.matchGet(existingMatchId)) throw new Error('Accepted challenge match is no longer available');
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

    assertPlayerProvisioningReady(nk, challenge.challenger_id);

    var ownsPendingRuntime = function(userId: string): boolean {
      if (!challenge.runtime_match_id) return false;
      var records = nk.storageRead([{ collection: 'player_state', key: 'game_state', userId: userId }]);
      return records.length > 0 && records[0].value.matchId === challenge.runtime_match_id;
    };

    // Safety Check: Check if acceptor is busy (in a game)
    var acceptorState = getPlayerGameStateFeatures(nk, ctx.userId);
    if (acceptorState && !['idle', 'selecting', 'ended'].includes(acceptorState) && !ownsPendingRuntime(ctx.userId)) {
      // Keep the challenge pending so the user can retry after they finish the match.
      logger.info('Challenge ' + challengeId + ' not accepted - acceptor busy (state: ' + acceptorState + ')');
      return JSON.stringify({ success: false, reason: 'acceptor_busy', retryable: true });
    }

    // Safety Check: Check if challenger is still online (check their session or recent activity)
    // Note: We check if challenger has an active game state which indicates they're online
    var challengerState = getPlayerGameStateFeatures(nk, challenge.challenger_id);
    // If challenger is in a game already, they can't join this challenge match
    if (challengerState && !['idle', 'selecting', 'ended'].includes(challengerState) && !ownsPendingRuntime(challenge.challenger_id)) {
      nk.sqlExec(
        `UPDATE pending_challenges SET status = 'expired_challenger_busy' WHERE id = $1 AND status = 'pending'`,
        [challengeId]
      );
      throw new Error('Challenger is currently in another match');
    }

    var blocked = nk.sqlQuery(`SELECT 1 FROM blocked_users WHERE
      (user_id=$1 AND blocked_user_id=$2) OR (user_id=$2 AND blocked_user_id=$1)`,
      [challenge.challenger_id, challenge.challenged_id]);
    if (Array.isArray(blocked) && blocked.length) throw new Error('Challenge is no longer available');
    // matchInit stores its identity while the lease is held. A caller dying
    // after runtime creation can adopt that same live runtime on retry.
    var matchId = challenge.runtime_match_id;
    if (matchId && !nk.matchGet(matchId)) {
      nk.sqlExec(`UPDATE pending_challenges SET runtime_match_id=NULL WHERE id=$1 AND status='pending' AND runtime_match_id=$2`,
        [challengeId, matchId]);
      matchId = null;
    }
    if (!matchId) matchId = nk.matchCreate('quiz_match', {
      category: challenge.category || 'general', isChallenge: 'true',
      player1: challenge.challenger_id, player2: challenge.challenged_id,
      challengeId: challengeId, challengeLeaseKey: lock.key, challengeLeaseOwner: lock.owner,
    });

    // Extract UUID from matchId (format is "uuid.nakama")
    // Database column is UUID type, so we need just the UUID part
    createdMatchId = matchId;
    var matchIdUuid = matchId.split('.')[0];

    // Both users own this runtime before acceptance becomes visible. CAS rejects
    // any concurrent queue/bot/challenge admission, including across nodes.
    var participants = [challenge.challenger_id, challenge.challenged_id].sort();
    for (var participant of participants) {
      claimedPlayers.push(participant);
      setPlayerGameState(nk, participant, 'matched', matchId);
    }

    acceptanceAttempted = true;
    var updateResult = nk.sqlQuery(`WITH accepted AS (
      UPDATE pending_challenges SET status = 'accepted', match_id = $1, runtime_match_id=$6
      WHERE id = $2 AND challenged_id = $3 AND status = 'pending' AND expires_at > NOW()
        AND EXISTS (SELECT 1 FROM runtime_locks WHERE lock_key = $4 AND owner = $5 AND expires_at > NOW())
        AND (runtime_match_id IS NULL OR runtime_match_id=$6)
        AND NOT EXISTS(SELECT 1 FROM blocked_users b WHERE
          (b.user_id=challenger_id AND b.blocked_user_id=challenged_id)
          OR (b.user_id=challenged_id AND b.blocked_user_id=challenger_id))
      RETURNING id
    ), marked AS (
      UPDATE notifications SET is_read = true, read_at = NOW()
      WHERE user_id = $3 AND type = 'friend_challenge' AND data::jsonb->>'challengeId' = $2::text
        AND EXISTS (SELECT 1 FROM accepted) RETURNING id
    ) SELECT id FROM accepted`, [matchIdUuid, challengeId, ctx.userId, lock.key, lock.owner, matchId]);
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
    var safeToDiscard = !acceptanceAttempted;
    if (createdMatchId && !accepted && acceptanceAttempted) {
      try {
        var receipts = nk.sqlQuery('SELECT status,runtime_match_id FROM pending_challenges WHERE id=$1', [activeChallengeId]);
        var receipt = Array.isArray(receipts) ? receipts[0] : null;
        accepted = !!(receipt && receipt.status === 'accepted' && receipt.runtime_match_id === createdMatchId);
        safeToDiscard = !accepted;
      } catch (_) { /* Ambiguous commit: preserve owned runtime for receipt-based retry. */ }
    }
    if (createdMatchId && !accepted && safeToDiscard) {
      try { nk.matchSignal(createdMatchId, 'discard_unjoined_challenge'); }
      catch (cleanupError) { logger.warn('Could not discard unused challenge runtime: ' + cleanupError); }
      for (var claimed of claimedPlayers) clearPlayerGameState(nk, claimed, createdMatchId);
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
