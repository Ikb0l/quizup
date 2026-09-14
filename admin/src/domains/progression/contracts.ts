import { z } from 'zod';

const count = z.number().int().safe();
const localized = z.object({ en: z.string(), uz: z.string() });
export const rulesSchema = z.object({
  attemptXp: count, correctXp: count, completionPerQuestion: count, completionQuestionCap: count,
  winXp: count, dailyXp: count, secondaryMultiplier: z.number(), dailyCap: count, secondaryDailyCap: count,
});
export const achievementSchema = z.object({
  id: z.string(), family: z.string(), threshold: count, name: localized, description: localized,
  icon: z.string(), rewardIds: z.array(z.string()),
}).passthrough();
export const rewardSchema = z.object({
  id: z.string(), kind: z.enum(['title', 'frame', 'cover']), name: localized, description: localized,
  asset: z.string().nullable(), requirement: localized, topicLevel: count.optional(), retired: z.boolean().optional(),
}).passthrough();
export const catalogueSchema = z.object({
  schemaVersion: z.literal(1), version: z.string(), rulesVersion: z.string(), hash: z.string(),
  enabled: z.boolean(), startsAt: z.string().nullable(), rules: rulesSchema,
  overallThresholds: z.array(count), topicThresholds: z.array(count),
  achievements: z.array(achievementSchema), rewards: z.array(rewardSchema),
  milestones: z.array(z.object({ level: count, scope: z.enum(['overall', 'topic']), rewardIds: z.array(z.string()) })),
}).passthrough();
export const controlSchema = z.object({
  epochId: z.string(), revision: count, rulesVersion: z.string(), catalogueVersion: z.string(),
  captureEnabled: z.boolean(), applyEnabled: z.boolean(), uiEnabled: z.boolean(), notificationsEnabled: z.boolean(),
  cohortPercent: count, startsAt: z.string().nullable(),
  scheduled: z.object({ rulesVersion: z.string(), catalogueVersion: z.string(), activatesAt: z.string() }).nullable().optional(),
});
const progress = z.object({ xp: count, level: count, nextLevelXp: count.nullable(), maxLevel: count }).passthrough();
export const receiptSchema = z.object({
  sourceId: z.string().nullable(), matchId: z.string().nullable(), status: z.string(), reason: z.string().nullable().optional(),
  rulesVersion: z.string().optional(), catalogueVersion: z.string().optional(), completedAt: z.string().nullable().optional(),
  overall: z.object({ delta: count, xpBefore: count, xpAfter: count, levelBefore: count, levelAfter: count }).passthrough().optional(),
  components: z.array(z.object({ key: z.string(), requested: count, granted: count })).optional(),
  topics: z.array(z.object({ topicId: z.string(), name: z.string(), delta: count }).passthrough()).optional(),
  unlocks: z.array(z.object({ kind: z.string(), id: z.string() })).optional(), limitations: z.array(z.string()).optional(),
  correctionSourceId: z.string().nullable().optional(),
}).passthrough();
const selectionsSchema = z.object({ titleId: z.string().nullable(), frameId: z.string().nullable(), coverId: z.string().nullable(), showcaseIds: z.array(z.string()) });
export const sourceSchema = z.object({
  id: z.string(), userId: z.string(), status: z.string(), sourceKind: z.string(), mode: z.string(),
  matchId: z.string().nullable(), sequence: count, attempts: count, completedAtMs: count,
  nextAttemptAt: z.string().nullable(), errorClass: z.string().nullable(), blockingSourceId: z.string().nullable(),
  invalidated: z.boolean(), receipt: receiptSchema.nullable(),
});
export const sourcesSchema = z.object({ items: z.array(sourceSchema), nextCursor: z.string().nullable() });
export const playerSchema = z.object({
  user: z.object({ id: z.string(), displayName: z.string(), username: z.string() }),
  snapshot: z.object({ revision: count, status: z.string(), overall: progress, selections: selectionsSchema,
    counters: z.record(z.string(), count), pendingCount: count, epochId: z.string() }).passthrough(),
  topics: z.array(z.object({ topicId: z.string(), name: z.string(), archived: z.boolean(), progress })),
  achievements: z.array(achievementSchema.extend({ progress: count, earned: z.boolean(), earnedAt: z.string().nullable() }).passthrough()),
  rewards: z.array(rewardSchema.extend({ instanceId: z.string(), owned: z.boolean(), equipped: z.boolean(), topicId: z.string().nullable().optional(), topicName: z.string().nullable().optional() }).passthrough()),
  receipts: z.object({ items: z.array(receiptSchema), nextCursor: z.string().nullable() }),
});
export const overviewSchema = z.object({
  control: controlSchema, catalogue: catalogueSchema,
  metrics: z.object({ players: count, totalXp: count, pending: count, reviewRequired: count, failedAttempts: count,
    corrections24h: count, oldestPendingSeconds: count.nullable(), outboxPending: count }),
  modes: z.array(z.object({ mode: z.string(), sources: count, xp: count })),
  releases: z.array(z.object({ rulesVersion: z.string(), catalogueVersion: z.string(), publishedAt: z.string(), activatesAt: z.string().nullable(), hash: z.string() })),
  drafts: z.array(z.object({ id: z.string(), revision: count, name: z.string(), updatedAt: z.string(), catalogue: catalogueSchema })),
  diagnostics: z.object({ checkedAccounts: count, nextCursor: z.string().nullable().default(null), mismatches: z.array(z.object({ userId: z.string(), xp: count, ledgerXp: count })),
    missingReceipts: count, unsupportedVersions: count, runner: z.record(z.string(), z.unknown()).nullable() }),
});
export const resultSchema = z.object({ success: z.boolean().optional() }).passthrough();
export const previewSchema = z.object({
  valid: z.boolean(), expectedRevision: count, previewHash: z.string().optional(),
  examples: z.array(z.object({ label: z.string(), overallXp: count, topicXp: count })).optional(),
  impact: z.record(z.string(), z.unknown()).optional(), catalogue: catalogueSchema.optional(),
}).passthrough();
export type Catalogue = z.infer<typeof catalogueSchema>;
export type Control = z.infer<typeof controlSchema>;
export type Overview = z.infer<typeof overviewSchema>;
export type Player = z.infer<typeof playerSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Receipt = z.infer<typeof receiptSchema>;
export type Preview = z.infer<typeof previewSchema>;
