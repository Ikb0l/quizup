import { z } from 'zod';
import type { SeasonAdminDetail, SeasonRules, SeasonPreview, SeasonSummary, SeasonValidation, SeasonParticipantDetail, SeasonCase, SeasonJob, SeasonAudit, SeasonStanding, SeasonReward } from '../../../../server/src/shared/seasons';
import { validateSeasonRules } from '../../../../server/src/shared/seasons';
export type { SeasonAdminDetail, SeasonRules, SeasonPreview, SeasonSummary, SeasonValidation, SeasonParticipantDetail, SeasonCase, SeasonJob, SeasonAudit, SeasonStanding, SeasonReward, SeasonOperation, SeasonOperationRequest, SeasonRewardDefinition, SeasonRewardRule } from '../../../../server/src/shared/seasons';
const localized = z.object({ en: z.string(), uz: z.string() }).strict();
const ms = z.number().int();
const nullableMs = ms.nullable();
const eligibility = z.enum(['eligible','review','disqualified','excluded']);
const state = z.enum(['draft','scheduled','active','settling','finalized','archived','cancelled']);
const delivery = z.enum(['pending','running','complete','review']);
export const seasonRulesSchema: z.ZodType<SeasonRules> = z.object({
  schemaVersion: z.literal(1), name: localized, description: localized,
  startsAtMs: ms, endsAtMs: ms, timezone: z.string(), predecessorId: z.string().nullable(),
  activationToleranceMs: ms, maxMatchDurationMs: ms, scope: z.enum(['global','topic']), topicId: z.string().nullable(),
  topics: z.array(z.object({ id: z.string(), key: z.string(), label: localized, revision: z.number().int() }).strict()), mode: z.literal('human_ranked'),
  seed: z.object({ mode: z.enum(['carry','soft']), base: z.number().int(), floor: z.number().int(), ceiling: z.number().int(), carryBps: z.number().int() }).strict(),
  scoring: z.object({ version: z.literal('season_fixed_delta_v1'), magnitude: z.number().int() }).strict(),
  qualification: z.object({ games: z.number().int(), opponents: z.number().int(), minimumQuestions: z.number().int(), answerCompletionBps: z.number().int() }).strict(),
  pairDailyCap: z.number().int(), ranks: z.array(z.object({ id: z.string(), minimumRating: z.number().int(), label: localized, asset: z.string() }).strict()),
  minimumPlacementField: z.number().int(), tiePolicy: z.literal('shared_rank_expand'), cancellationPolicy: z.literal('no_competitive_rewards'), reviewPolicy: z.literal('hold_until_resolved'),
  rewards: z.array(z.object({ id: z.string(), version: z.number().int(), kind: z.enum(['title','frame','cover']), name: localized, description: localized, asset: z.string().nullable() }).strict()),
  rewardRules: z.array(z.object({ id: z.string(), family: z.string(), basis: z.enum(['participation','earned_tier','placement']), rewardId: z.string(), minimumGames: z.number().int().optional(), minimumOpponents: z.number().int().optional(), minimumRating: z.number().int().optional(), maximumPlace: z.number().int().optional() }).strict()),
  notifications: z.object({ start: z.boolean(), results: z.boolean(), rewards: z.boolean() }).strict(),
}).strict();
export function validateDraft(rules: SeasonRules) {
  const issues = validateSeasonRules(rules);
  try { new Intl.DateTimeFormat('en', { timeZone: rules.timezone }).format(); }
  catch { issues.push({ code: 'invalid_timezone', path: 'timezone', message: 'Choose a valid IANA timezone.', severity: 'blocking' }); }
  return issues;
}
export const seasonSummarySchema: z.ZodType<SeasonSummary> = z.object({
  id: z.string(), seasonId: z.string(), seasonNumber: z.number().int(), schemaVersion: z.literal(1), name: localized,
  state, revision: z.number().int(), rulesRevision: z.number().int(), presentationRevision: z.number().int(), rulesHash: z.string().nullable(),
  admissionsPaused: z.boolean(), scheduledStartsAtMs: ms, actualStartsAtMs: nullableMs, endsAtMs: ms, settlesByMs: ms, timezone: z.string(),
  scope: z.enum(['global','topic']), topicId: z.string().nullable(), participants: z.number().int(), qualifiedPlayers: z.number().int(), pendingResults: z.number().int(), openCases: z.number().int(), delivery, outcomeRevision: z.number().int(), cancellationReason: z.string().nullable(),
});
export const seasonValidationSchema: z.ZodType<SeasonValidation> = z.object({ valid: z.boolean(), issues: z.array(z.object({ code: z.string(), path: z.string(), message: z.string(), severity: z.enum(['blocking','warning']) })), checkedAtMs: ms, rulesHash: z.string(), dependencyHash: z.string(), ready: z.boolean() });
export const seasonPreviewSchema: z.ZodType<SeasonPreview> = z.object({ seasonId: z.string(), revision: z.number().int(), rules: seasonRulesSchema, validation: seasonValidationSchema, previewId: z.string(), generatedAtMs: ms, expiresAtMs: ms, sample: z.object({ accounts: z.number().int(), activeAccounts: z.number().int(), windowDays: z.number().int(), estimate: z.literal(true) }), seeds: z.array(z.object({ source: z.number(), seed: z.number() })), scenarios: z.array(z.object({ id: z.string(), label: z.string(), rating: z.number(), qualified: z.boolean(), place: z.number().int().nullable(), rewardIds: z.array(z.string()) })) });
export const seasonDetailSchema: z.ZodType<SeasonAdminDetail> = z.object({ schemaVersion: z.literal(1), season: seasonSummarySchema, rules: seasonRulesSchema, validation: seasonValidationSchema.nullable(), latestPreview: seasonPreviewSchema.nullable(), serverNowMs: ms, metrics: z.object({ admissions: z.number().int(), unresolvedAdmissions: z.number().int(), capturedResults: z.number().int(), appliedResults: z.number().int(), pendingResults: z.number().int(), reviewResults: z.number().int(), oldestPendingAtMs: nullableMs, entitlements: z.number().int(), granted: z.number().int(), revoked: z.number().int(), pendingDelivery: z.number().int(), openCases: z.number().int(), ledgerMismatches: z.number().int(), workerHeartbeatAtMs: nullableMs, blockers: z.array(z.string()) }) });
export const seasonListSchema = z.object({ schemaVersion: z.literal(1), seasons: z.array(seasonSummarySchema), nextCursor: z.string().nullable(), serverNowMs: ms });
export const standingSchema: z.ZodType<SeasonStanding> = z.object({ userId: z.string(), displayName: z.string(), avatarUrl: z.string(), place: z.number().int().nullable(), rating: z.number().int(), earnedPeakRating: z.number().int().nullable(), gamesPlayed: z.number().int(), ratedGames: z.number().int(), qualifyingGames: z.number().int(), distinctOpponents: z.number().int(), eligibility, qualified: z.boolean(), revision: z.number().int() });
export const caseSchema: z.ZodType<SeasonCase> = z.object({ id: z.string(), seasonId: z.string(), userId: z.string().nullable(), matchId: z.string().nullable(), state: z.enum(['open','released','disqualified','excluded']), reason: z.string(), evidence: z.array(z.string()), createdAtMs: ms, resolvedAtMs: nullableMs, decisionReason: z.string().nullable() });
export const jobSchema: z.ZodType<SeasonJob> = z.object({ id: z.string(), seasonId: z.string().nullable(), kind: z.string(), state: z.string(), generation: z.number().int(), attempts: z.number().int(), leaseOwner: z.string().nullable(), leaseExpiresAtMs: nullableMs, nextAttemptAtMs: ms, checkpoint: z.number().int(), error: z.string().nullable(), updatedAtMs: ms });
export const auditSchema: z.ZodType<SeasonAudit> = z.object({ id: z.number().int(), seasonId: z.string(), operationId: z.string(), actorId: z.string().nullable(), action: z.string(), reason: z.string().nullable(), createdAtMs: ms, before: z.unknown(), after: z.unknown() });
export const rewardSchema: z.ZodType<SeasonReward> = z.object({ instanceId: z.string(), entitlementId: z.string().nullable(), seasonId: z.string(), definition: z.object({ id: z.string(), version: z.number().int(), kind: z.enum(['title','frame','cover']), name: localized, description: localized, asset: z.string().nullable() }), rule: z.object({ id: z.string(), family: z.string(), basis: z.enum(['participation','earned_tier','placement']), rewardId: z.string(), minimumGames: z.number().int().optional(), minimumOpponents: z.number().int().optional(), minimumRating: z.number().int().optional(), maximumPlace: z.number().int().optional() }), state: z.enum(['locked','pending','granted','revoked','review']), receiptId: z.string().nullable(), grantedAtMs: nullableMs, acknowledgedAtMs: nullableMs, equipped: z.boolean() });
export const participantDetailSchema: z.ZodType<SeasonParticipantDetail> = z.object({ seasonId: z.string(), userId: z.string(), entry: standingSchema.nullable(), seed: z.object({ sourceRating: z.number(), seedRating: z.number(), capturedAtMs: ms }).nullable(), results: z.array(z.object({ matchId: z.string(), sourceId: z.string().nullable(), status: z.string(), reason: z.string().nullable(), beforeRating: z.number().int().nullable(), afterRating: z.number().int().nullable(), delta: z.number().int().nullable(), qualificationCredit: z.boolean(), completedAtMs: nullableMs, ordinal: z.number().int() })), nextResultsCursor: z.string().nullable(), rewards: z.array(rewardSchema), cases: z.array(caseSchema) });
export const seasonControlSchema = z.object({ workerStages: z.array(z.object({ name:z.string(),lastAttemptAtMs:nullableMs,lastSuccessAtMs:nullableMs,error:z.string().nullable() })).optional(), revision: z.number().int(), admissionsEnabled: z.boolean(), applicationEnabled: z.boolean(), grantsEnabled: z.boolean(), deliveryEnabled: z.boolean(), uiEnabled: z.boolean(), publicationEnabled: z.boolean(), workerHeartbeatAtMs: nullableMs, schemaReady: z.boolean(), publicationReady: z.boolean() });
export type SeasonControl = z.infer<typeof seasonControlSchema>;

export const seasonCorrectionPreviewSchema = z.object({ previewId:z.string(),revision:z.number().int(),affectedPlayers:z.number().int(),grantsAdded:z.number().int(),grantsRevoked:z.number().int(),expiresAtMs:ms });
export const seasonDependencyImpactSchema = z.object({kind:z.enum(['topic','rank','reward']),id:z.string(),references:z.array(z.object({seasonId:z.string(),seasonNumber:z.number().int(),name:localized,state:z.string(),admissionsPaused:z.boolean(),rulesRevision:z.number().int(),lockedFields:z.array(z.string())})),blocked:z.boolean(),total:z.number().int().nonnegative(),message:z.string()});
export const seasonControlAuditPageSchema = z.object({audit:z.array(z.object({id:z.number().int(),operationId:z.string(),actorId:z.string(),reason:z.string(),createdAtMs:ms,before:z.unknown(),after:z.unknown()})),nextCursor:z.string().nullable()});
