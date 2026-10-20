import type { FairPlayDetail } from './contracts';
export const reviewActor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const reviewPlayer = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const reviewCase = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export function fairPlayFixture(): FairPlayDetail {
  const now = new Date().toISOString();
  const signal = { key: 'repeated_forfeit_gains' as const, label: 'Repeated forfeit gains', count: 3, threshold: 3,
    opponentIds: ['dddddddd-dddd-4ddd-8ddd-dddddddddddd'], oneSidedWins: 3, oneSidedGames: 3, gain: 90, totalPositiveGain: 90, concentrationBps: 10000 };
  return {
    case: { id: reviewCase, userId: reviewPlayer, username: 'player', displayName: 'Player One', detectorFamily: 'ranked_gain_patterns',
      reasonSummary: 'Repeated forfeit gains against a one-sided opponent', priority: 'normal', status: 'open', signals: [signal], matchCount: 3,
      revision: 1, evidenceRevision: 1, assignedTo: null, assignedName: null, createdAt: now, updatedAt: now, newestEvidenceAt: now,
      resolution: null, monitorUntil: null, previousCaseId: null },
    evidence: { revision: 1, detectorVersion: 'combined-patterns-v1', fingerprint: 'fixture', windowStart: now, windowEnd: now, generatedAt: now,
      thresholds: { windowDays: 7, forfeitWins: 3, pairWinBps: 8000, minimumWins: 6, gainConcentrationBps: 8000, maximumNewOpponents: 3, newAccountDays: 14 },
      signals: [signal], matches: [{ matchId: 'game:one/with spaces', completedAt: now, opponentId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
        opponentUsername: 'opponent', opponentDisplayName: 'Opponent', opponentCreatedAt: now, opponentAgeDays: 10,
        outcome: 'win', reason: 'forfeit', category: 'general', ratingScope: 'global', actualGain: 30, globalGain: 30, topicGain: 30,
        globalBefore: 1500, globalAfter: 1530, topicBefore: 1000, topicAfter: 1030, receiptAppliedAt: now }], truncated: false, limitations: ['Opponent availability is unknown.'] },
    events: [{ id: 'event-one', action: 'created', actorId: null, actorName: 'Evidence scanner', reason: 'Combined signals require human review.', createdAt: now, revision: 1, evidenceRevision: 1, metadata: {} }],
    eventsTruncated: false,
    health: { lastStartedAt: now, lastSuccessAt: now, stale: false, status: 'ready', pendingSources: 0, oldestPendingAt: null,
      failedSources: 0, pendingSubjects: 0, failedSubjects: 0, sourceLagSeconds: null, lastError: null, backfillStartedAt: now },
  };
}
