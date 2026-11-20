import { z } from 'zod';

const operationsPolicySchema = z.object({
  mode: z.enum(['live','multi_day']), timezone: z.string(), dayStart: z.string(), dayEnd: z.string(),
  roundsPerDay: z.number(), windowMinutes: z.number(), restMinutes: z.number(), checkinMinutes: z.number(),
  noShowMinutes: z.number(), disconnectSeconds: z.number(), appealMinutes: z.number(),
  publication: z.enum(['automatic','manual']), replayBudget: z.number(), outageSeconds: z.number(),
});

const rewardEntrySchema = z.object({
  coins: z.number().optional(),
  badge: z.string().optional(),
  mmr_bonus: z.coerce.number().optional(),
  competition_points: z.coerce.number().optional(),
}).passthrough();

const bestOfResyncSchema = z.object({
  scanned: z.coerce.number().optional().default(0),
  updated: z.coerce.number().optional().default(0),
  skipped: z.coerce.number().optional().default(0),
  wouldUpdate: z.coerce.number().optional().default(0),
}).partial();

export const tournamentSummarySchema = z.object({
  id: z.string(),
  revision: z.coerce.number().default(1),
  operationsEnabled: z.boolean().optional().default(false),
  operationsPolicy: operationsPolicySchema.nullable().optional(),
  archivedAt: z.string().nullable().optional(),
  contentFrozenAt: z.string().nullable().optional(),
  name: z.string(),
  description: z.string().nullable().optional().default(''),
  format: z.string(),
  bracketSize: z.coerce.number(),
  category: z.string().nullable().optional(),
  ratingSource: z.enum(['global','topic']).optional(),
  ratingTopic: z.string().nullable().optional(),
  eligibilityMode: z.enum(['open','mmr_range','top_n','selected','mixed']).optional(),
  qualificationVersion: z.coerce.number().optional(),
  qualificationRules: z.record(z.string(),z.unknown()).optional(),
  qualificationSnapshot: z.record(z.string(),z.unknown()).nullable().optional(),
  matchRatingMode: z.enum(['topic_policy','unrated']).optional(),
  placementRewardPolicy: z.enum(['legacy_mmr','progression']).optional(),
  overtimeEnabled: z.boolean().optional(),
  minMmr: z.coerce.number(),
  maxMmr: z.coerce.number(),
  questionCount: z.coerce.number(),
  registrationStart: z.string(),
  registrationEnd: z.string(),
  tournamentStart: z.string(),
  status: z.string(),
  currentRound: z.coerce.number().optional().default(0),
  rewards: z.record(z.string(), rewardEntrySchema).optional().default({}),
  allowSpectators: z.boolean().optional().default(true),
  progressionEligible: z.boolean().optional().default(false),
  seedingMode: z.string().optional().default('mmr'),
  bestOfByRound: z.record(z.string(), z.unknown()).optional().default({}),
  grandFinalReset: z.boolean().optional().default(false),
  botPolicy: z.record(z.string(), z.unknown()).optional().default({}),
  botPolicyOverride: z.record(z.string(), z.unknown()).optional().default({}),
  registeredCount: z.coerce.number().optional().default(0),
  participantCount: z.coerce.number(),
  isRegistered: z.boolean().optional(),
  eligibilityMmr: z.coerce.number().optional(),
  eligibilityMmrBasis: z.string().optional(),
  isEligible: z.boolean().optional(),
  canDelete: z.boolean().optional().default(false),
});

export const tournamentsListResponseSchema = z.object({
  tournaments: z.array(tournamentSummarySchema),
  hasMore: z.boolean().default(false),
  limit: z.coerce.number().optional(),
  offset: z.coerce.number().optional(),
});

export const tournamentParticipantSchema = z.object({
  id: z.string(),
  userId: z.string().nullable().optional(),
  displayName: z.string(),
  seedNumber: z.coerce.number(),
  mmrAtRegistration: z.coerce.number(),
  status: z.string(),
  isBot: z.boolean().optional().default(false),
  botProfileId: z.string().nullable().optional(),
  botInfluenced: z.boolean().optional().default(false),
  finalPlacement: z.coerce.number().nullable().optional(),
  matchesPlayed: z.coerce.number(),
  matchesWon: z.coerce.number(),
  totalScore: z.coerce.number(),
});

export const tournamentMatchSchema = z.object({
  id: z.string(),
  roundNumber: z.coerce.number(),
  matchNumber: z.coerce.number(),
  bracketType: z.string(),
  player1Id: z.string().nullable().optional(),
  player2Id: z.string().nullable().optional(),
  winnerId: z.string().nullable().optional(),
  player1UserId: z.string().nullable().optional(),
  player2UserId: z.string().nullable().optional(),
  winnerUserId: z.string().nullable().optional(),
  player1IsBot: z.boolean().optional().default(false),
  player2IsBot: z.boolean().optional().default(false),
  winnerIsBot: z.boolean().optional().default(false),
  player1Score: z.coerce.number().nullable().optional(),
  player2Score: z.coerce.number().nullable().optional(),
  status: z.string(),
  scheduledTime: z.string().nullable().optional(),
  startedAt: z.string().nullable().optional(),
  completedAt: z.string().nullable().optional(),
  spectatorCount: z.coerce.number().optional().default(0),
  nakamaMatchId: z.string().nullable().optional(),
  bestOf: z.coerce.number().optional().default(1),
  seriesWinsPlayer1: z.coerce.number().optional().default(0),
  seriesWinsPlayer2: z.coerce.number().optional().default(0),
  seriesGameCount: z.coerce.number().optional().default(0),
});

export const tournamentDetailSchema = z.object({
  tournament: tournamentSummarySchema.extend({
    timePerQuestionMs: z.coerce.number().nullable().optional(),
    totalRounds: z.coerce.number().nullable().optional(),
    bankPolicy: z.enum(['private','ordinary']).optional(),
    questionPoolIds: z.array(z.string()).optional().default([]),
  }),
  participants: z.array(tournamentParticipantSchema),
  matches: z.array(tournamentMatchSchema),
  isRegistered: z.boolean(),
  userParticipant: z.object({
    id: z.string(),
    status: z.string(),
  }).nullable(),
});

export const tournamentMutationSuccessSchema = z.object({
  success: z.boolean(),
  alreadyStarted: z.boolean().optional(),
  tournamentId: z.string().nullable().optional(),
  participantId: z.string().nullable().optional(),
  oldSeed: z.coerce.number().optional(),
  newSeed: z.coerce.number().optional(),
  participantCount: z.coerce.number().optional(),
  shuffledCount: z.coerce.number().optional(),
  dryRun: z.boolean().optional(),
  bestOfResync: bestOfResyncSchema.optional(),
});

export type TournamentSummary = z.infer<typeof tournamentSummarySchema>;
export type TournamentParticipant = z.infer<typeof tournamentParticipantSchema>;
export type TournamentMatch = z.infer<typeof tournamentMatchSchema>;
export type TournamentDetail = z.infer<typeof tournamentDetailSchema>;
export type TournamentsListResponse = z.infer<typeof tournamentsListResponseSchema>;
export type TournamentMutationSuccess = z.infer<typeof tournamentMutationSuccessSchema>;

const diagnosticPlayerSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  isBot: z.boolean(),
  ready: z.boolean(),
  status: z.string(),
});

export const tournamentProgressSnapshotSchema = z.object({
  tournament: z.object({
    id: z.string(),
    name: z.string(),
    status: z.string(),
    format: z.string(),
    currentRound: z.number(),
    totalRounds: z.number(),
    bracketSize: z.number(),
  }),
  summary: z.record(z.string(), z.number()),
  rounds: z.array(z.object({
    bracketType: z.string(),
    roundNumber: z.number(),
    totalCount: z.number(),
    pendingCount: z.number(),
    readyCount: z.number(),
    inProgressCount: z.number(),
    resolvedCount: z.number(),
  })),
  checkedAt: z.string(),
  lastProgressionAt: z.string().nullable(),
  readinessTimeoutMs: z.number(),
  matches: z.array(z.object({
    id: z.string(),
    bracketType: z.string(),
    roundNumber: z.number(),
    matchNumber: z.number(),
    status: z.string(),
    bestOf: z.number(),
    seriesGameCount: z.number(),
    seriesWinsPlayer1: z.number(),
    seriesWinsPlayer2: z.number(),
    player1: diagnosticPlayerSchema.nullable(),
    player2: diagnosticPlayerSchema.nullable(),
    readyAt: z.string().nullable(),
    startedAt: z.string().nullable(),
    lastActivityAt: z.string().nullable(),
    runtimeId: z.string().nullable(),
    runtimeState: z.enum(['live', 'missing', 'unknown', 'starting', 'none']),
    condition: z.string(),
    severity: z.enum(['info', 'warning']),
    explanation: z.string(),
  })),
  locks: z.array(z.object({ key: z.string(), expiresAt: z.string(), active: z.boolean() })),
  recovery: z.object({ allowed: z.boolean(), explanation: z.string() }),
});

export const tournamentRecoveryResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
  snapshot: tournamentProgressSnapshotSchema,
});

export type TournamentProgressSnapshot = z.infer<typeof tournamentProgressSnapshotSchema>;
export type TournamentRecoveryResponse = z.infer<typeof tournamentRecoveryResponseSchema>;
