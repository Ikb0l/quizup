import { z } from 'zod';

const timestamp = z.string();
export const fairPlayStatusSchema = z.enum(['open', 'reviewing', 'monitoring', 'closed']);
export const fairPlayActionSchema = z.enum(['claim', 'release', 'note', 'monitor', 'clear', 'confirm', 'reopen']);
export const fairPlayHealthSchema = z.object({
  lastStartedAt: timestamp.nullable(), lastSuccessAt: timestamp.nullable(),
  stale: z.boolean(), status: z.enum(['ready', 'stale', 'unavailable']),
  pendingSources: z.number().int().nonnegative(), oldestPendingAt: timestamp.nullable(),
  failedSources: z.number().int().nonnegative(), sourceLagSeconds: z.number().nonnegative().nullable(),
  pendingSubjects: z.number().int().nonnegative(), failedSubjects: z.number().int().nonnegative(),
  lastError: z.string().nullable(), backfillStartedAt: timestamp.nullable(),
});
export const fairPlaySignalSchema = z.object({
  key: z.enum(['repeated_forfeit_gains', 'new_opponent_gain_concentration']),
  label: z.string(), count: z.number(), threshold: z.number(),
  opponentIds: z.array(z.string()), oneSidedWins: z.number().int(), oneSidedGames: z.number().int(),
  gain: z.number(), totalPositiveGain: z.number(), concentrationBps: z.number().int(),
});
export const fairPlayCaseSchema = z.object({
  id: z.string(), userId: z.string(), username: z.string(), displayName: z.string(),
  detectorFamily: z.string(), reasonSummary: z.string(), priority: z.enum(['normal', 'high']),
  status: fairPlayStatusSchema, signals: z.array(fairPlaySignalSchema), matchCount: z.number().int(),
  revision: z.number().int(), evidenceRevision: z.number().int(), assignedTo: z.string().nullable(), assignedName: z.string().nullable(),
  createdAt: timestamp, updatedAt: timestamp, newestEvidenceAt: timestamp,
  resolution: z.enum(['cleared', 'confirmed']).nullable(), monitorUntil: timestamp.nullable(),
  previousCaseId: z.string().nullable(),
});
export const fairPlayMatchSchema = z.object({
  matchId: z.string(), completedAt: timestamp, opponentId: z.string(), opponentUsername: z.string(),
  opponentDisplayName: z.string(), opponentCreatedAt: timestamp, opponentAgeDays: z.number(),
  outcome: z.enum(['win', 'loss', 'draw']), reason: z.string(), category: z.string(),
  ratingScope: z.enum(['global', 'topic']), actualGain: z.number(), globalGain: z.number(), topicGain: z.number(),
  globalBefore: z.number(), globalAfter: z.number(), topicBefore: z.number(), topicAfter: z.number(),
  receiptAppliedAt: timestamp,
});
export const fairPlayEvidenceSchema = z.object({
  revision: z.number().int(), detectorVersion: z.string(), fingerprint: z.string(),
  windowStart: timestamp, windowEnd: timestamp, generatedAt: timestamp,
  thresholds: z.object({ windowDays: z.number(), forfeitWins: z.number(), pairWinBps: z.number(),
    minimumWins: z.number(), gainConcentrationBps: z.number(), maximumNewOpponents: z.number(), newAccountDays: z.number() }),
  signals: z.array(fairPlaySignalSchema), matches: z.array(fairPlayMatchSchema),
  truncated: z.boolean(), limitations: z.array(z.string()),
});
export const fairPlayEventSchema = z.object({
  id: z.string(), action: z.string(), actorId: z.string().nullable(), actorName: z.string(),
  reason: z.string(), createdAt: timestamp, revision: z.number().int(), evidenceRevision: z.number().int(),
  metadata: z.record(z.string(), z.unknown()),
});
export const fairPlayDetailSchema = z.object({
  case: fairPlayCaseSchema, evidence: fairPlayEvidenceSchema, events: z.array(fairPlayEventSchema),
  eventsTruncated: z.boolean(), health: fairPlayHealthSchema,
});
export const fairPlayListRequestSchema = z.object({
  status: fairPlayStatusSchema.optional(), cursor: z.string().max(300).optional(), limit: z.number().int().min(1).max(50).optional(),
});
export const fairPlayListSchema = z.object({ items: z.array(fairPlayCaseSchema), nextCursor: z.string().nullable(), health: fairPlayHealthSchema });
export const fairPlayReviewRequestSchema = z.object({
  id: z.string().uuid(), operationId: z.string().uuid(), expectedRevision: z.number().int().positive(),
  expectedEvidenceRevision: z.number().int().positive(), action: fairPlayActionSchema,
  reason: z.string().trim().min(5).max(1000), monitorUntil: timestamp.optional(),
});
export const fairPlayReviewResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), detail: fairPlayDetailSchema }),
  z.object({ ok: z.literal(false), error: z.object({ code: z.enum(['conflict', 'permission', 'validation', 'not_found', 'operation_reused', 'unavailable']), message: z.string() }) }),
]);
export type FairPlayStatus = z.infer<typeof fairPlayStatusSchema>;
export type FairPlayAction = z.infer<typeof fairPlayActionSchema>;
export type FairPlayHealth = z.infer<typeof fairPlayHealthSchema>;
export type FairPlayCase = z.infer<typeof fairPlayCaseSchema>;
export type FairPlayEvidence = z.infer<typeof fairPlayEvidenceSchema>;
export type FairPlayEvent = z.infer<typeof fairPlayEventSchema>;
export type FairPlayDetail = z.infer<typeof fairPlayDetailSchema>;
export type FairPlayList = z.infer<typeof fairPlayListSchema>;
export type FairPlayReviewRequest = z.infer<typeof fairPlayReviewRequestSchema>;
export type FairPlayReviewResult = z.infer<typeof fairPlayReviewResultSchema>;
export const fairPlayStatusLabels: Record<FairPlayStatus, string> = { open: 'New', reviewing: 'In review', monitoring: 'Monitoring', closed: 'Closed' };
