import { z } from 'zod';
import type {
  ChampionshipAdminDetail, ChampionshipAuditPage, ChampionshipCandidate,
  ChampionshipCandidatesPage, ChampionshipConfig, ChampionshipFulfillment,
  ChampionshipHonor, ChampionshipResultsPage,
} from '../../../../server/src/shared/championship';

export type * from '../../../../server/src/shared/championship';
const localized = z.object({ en: z.string(), uz: z.string() });
const integer = z.number().int();
const timestamp = integer.nullable();
const operationsPolicySchema = z.object({ mode: z.enum(['live', 'multi_day']), timezone: z.string(), dayStart: z.string(), dayEnd: z.string(), roundsPerDay: integer,
  windowMinutes: integer, restMinutes: integer, checkinMinutes: integer, noShowMinutes: integer, disconnectSeconds: integer, appealMinutes: integer,
  publication: z.enum(['automatic', 'manual']), replayBudget: integer, outageSeconds: integer });
export const championshipPrizeSchema = z.object({
  id: z.string(), name: localized, description: localized, maximumPlace: integer,
});
export const championshipConfigSchema: z.ZodType<ChampionshipConfig> = z.object({
  schemaVersion: z.literal(1), capacity: integer, title: localized, description: localized,
  delivery: z.enum(['online', 'in_person']).optional(),
  online: z.object({ format: z.enum(['single_elimination','double_elimination']), qualificationMode: z.enum(['automatic','review']),
    reserveCount: integer, minParticipants: integer, questionCount: integer, timePerQuestionMs: integer,
    earlyBestOf: z.union([z.literal(1),z.literal(3),z.literal(5)]), semifinalBestOf: z.union([z.literal(1),z.literal(3),z.literal(5)]), finalBestOf: z.union([z.literal(1),z.literal(3),z.literal(5)]),
    grandFinalReset: z.boolean(), allowSpectators: z.boolean(), startMode: z.enum(['scheduled','manual']), resultsMode: z.enum(['automatic','review']), startGraceMinutes: integer,
    operationsPolicy: operationsPolicySchema.optional(), topicKey: z.string().optional(), questionPoolIds: z.array(z.string()).optional(),
  }).optional(),
  eventStartsAtMs: integer, eventEndsAtMs: timestamp, timezone: z.string(),
  venue: localized, address: localized, attendanceInstructions: localized, rules: localized,
  rsvpDeadlineMs: integer, tiePolicy: z.literal('rating_qualifying_games_opponents_rated_games_user_id'),
  prizes: z.array(championshipPrizeSchema),
});
export const championshipHonorSchema: z.ZodType<ChampionshipHonor> = z.object({
  kind: z.enum(['qualifier', 'finalist', 'champion']), earnedAtMs: integer,
  seasonId: z.string(), championshipId: z.string(),
});
export const championshipCandidateSchema: z.ZodType<ChampionshipCandidate> = z.object({
  userId: z.string(), displayName: z.string(), avatarUrl: z.string(), qualificationOrder: integer,
  seasonPlace: integer.nullable(), rating: integer, qualifyingGames: integer,
  distinctOpponents: integer, ratedGames: integer,
  review: z.enum(['pending', 'verified', 'disqualified']), reviewReason: z.string().nullable(),
  invitation: z.enum(['none', 'review_pending', 'waitlisted', 'invited', 'accepted', 'declined', 'expired', 'checked_in', 'disqualified']),
  revision: integer, invitedAtMs: timestamp, respondedAtMs: timestamp, checkedInAtMs: timestamp,
  waitlistPosition: integer.nullable(), honors: z.array(championshipHonorSchema),
});
export const championshipDetailSchema: z.ZodType<ChampionshipAdminDetail> = z.object({
  schemaVersion: z.literal(1), seasonId: z.string(), serverNowMs: integer, available: z.boolean(),
  championshipId: z.string().nullable(), state: z.enum(['draft', 'published', 'inviting', 'check_in', 'completed', 'cancelled']).nullable(),
  revision: integer, config: championshipConfigSchema.nullable(), scope: z.enum(['global', 'topic']),
  topicId: z.string().nullable(), topics: z.array(z.object({ id: z.string(), key: z.string(), label: localized, revision: integer })),
  cutoff: z.object({
    capacity: integer, candidateCount: integer, snapshotId: z.string().nullable(),
    outcomeRevision: integer.nullable(), frozenAtMs: timestamp,
    tiePolicy: z.literal('rating_qualifying_games_opponents_rated_games_user_id'),
    cutoffRating: integer.nullable(), tiedAtCutoff: integer, selection: z.enum(['provisional', 'frozen']), sourceChanged: z.boolean(),
  }).nullable(),
  own: championshipCandidateSchema.nullable(), capabilities: z.object({ accept: z.boolean(), decline: z.boolean() }),
  resultsPublishedAtMs: timestamp,
  online: z.object({ calendarError: z.string().nullable().optional(), calendar: z.object({ minimumWindowMinutes: integer, waves: integer, windows: z.array(z.object({ bracketType: z.string(), roundNumber: integer, finalNumber: integer, opensAt: z.string(), closesAt: z.string() })) }).nullable().optional(), tournamentId: z.string().nullable(), status: z.enum(['waiting_for_season','inviting','scheduled','awaiting_start','playing','paused','results_review','results_pending','completed','cancelled','attention']),
    tournamentStatus: z.string().nullable(), entrants: integer, minimumEntrants: integer,
    reason: z.enum(['source_changed','season_unsettled','insufficient_entrants','content_unavailable','admissions_paused','no_winner','start_delayed','entrant_review','service_unavailable','cancelled']).nullable(),
  }).nullable().optional(),
  sourceReview: z.object({ currentOutcomeRevision: integer, canPublishFrozenResults: z.boolean() }).optional(),
  counts: z.object({ pendingReview: integer, verified: integer, disqualified: integer, invited: integer, accepted: integer, waitlisted: integer, checkedIn: integer }),
});
export const championshipCandidatesSchema: z.ZodType<ChampionshipCandidatesPage> = z.object({
  candidates: z.array(championshipCandidateSchema), nextCursor: z.string().nullable(),
});
export const championshipResultsSchema: z.ZodType<ChampionshipResultsPage> = z.object({
  schemaVersion: z.literal(1), championshipId: z.string().nullable(), seasonId: z.string(), revision: integer,
  results: z.array(z.object({
    userId: z.string(), displayName: z.string(), avatarUrl: z.string(), place: integer,
    note: z.string().nullable(), honors: z.array(championshipHonorSchema),
  })), nextCursor: z.string().nullable(), serverNowMs: integer,
});
export const championshipFulfillmentSchema: z.ZodType<ChampionshipFulfillment> = z.object({
  id: z.string(), userId: z.string(), prize: championshipPrizeSchema,
  state: z.enum(['pending', 'fulfilled', 'unclaimed']), revision: integer,
  reason: z.string().nullable(), recordedAtMs: timestamp,
});
export const championshipFulfillmentsSchema = z.object({
  fulfillments: z.array(championshipFulfillmentSchema), nextCursor: z.string().nullable(),
});
export const championshipAuditSchema: z.ZodType<ChampionshipAuditPage> = z.object({
  audit: z.array(z.object({ id: integer, operationId: z.string(), actorId: z.string(), action: z.string(),
    reason: z.string(), createdAtMs: integer, before: z.unknown(), after: z.unknown() })),
  nextCursor: z.string().nullable(),
});
