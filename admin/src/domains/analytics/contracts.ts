import { z } from 'zod';

const activityPipelineSchema = z.object({
  coverageStartAt: z.string(),
  coverageStartDate: z.string(),
  lastActivityAt: z.string().nullable(),
  lastMatchAt: z.string().nullable(),
  lastRetentionAt: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
  lastError: z.string().nullable(),
});

export const analyticsDashboardStatsSchema = z.object({
  dau: z.coerce.number().nullable(),
  wau: z.coerce.number().nullable(),
  mau: z.coerce.number().nullable(),
  activityPipeline: activityPipelineSchema.nullable(),
  totalUsers: z.coerce.number().optional().default(0),
  matchesToday: z.coerce.number().optional().default(0),
  totalDonationsCents: z.coerce.number().optional().default(0),
  activeTournaments: z.coerce.number().optional().default(0),
});

export const engagementDataSchema = z.object({
  date: z.string(),
  activeUsers: z.coerce.number().optional().default(0),
  totalMatches: z.coerce.number().optional().default(0),
  totalSessions: z.coerce.number().optional().default(0),
  totalSessionSeconds: z.coerce.number().optional().default(0),
  avgSessionSeconds: z.coerce.number().nullable().optional().default(null),
});

export const engagementResponseSchema = z.object({
  data: z.array(engagementDataSchema).optional().default([]),
});

export const questionAnalyticsSchema = z.object({
  id: z.string(),
  category: z.string(),
  difficulty: z.string(),
  questionText: z.string(),
  timesShown: z.coerce.number().optional().default(0),
  timesCorrect: z.coerce.number().optional().default(0),
  accuracyPct: z.coerce.number().nullable().optional().default(null),
  revision: z.coerce.number().optional().default(1), sampleSufficient: z.boolean().optional().default(false),
  avgAnswerTimeMs: z.coerce.number().optional().default(0),
});

export const questionAnalyticsResponseSchema = z.object({
  questions: z.array(questionAnalyticsSchema).optional().default([]),
});

export const questionStatsSchema = z.object({
  total: z.coerce.number().optional().default(0),
  easy: z.coerce.number().optional().default(0),
  medium: z.coerce.number().optional().default(0),
  hard: z.coerce.number().optional().default(0),
});

export const questionStatsResponseSchema = z.object({
  categories: z.record(z.string(), questionStatsSchema).optional().default({}),
});

export const retentionCohortSchema = z.object({
  cohortDate: z.string(),
  cohortSize: z.coerce.number().optional().default(0),
  day1Pct: z.coerce.number().nullable(),
  day7Pct: z.coerce.number().nullable(),
  day30Pct: z.coerce.number().nullable(),
});

export const retentionCohortsResponseSchema = z.object({
  cohorts: z.array(retentionCohortSchema).optional().default([]),
});

export const tournamentAnalyticsSchema = z.object({
  uniqueParticipants: z.coerce.number().optional().default(0),
  totalParticipations: z.coerce.number().optional().default(0),
  avgParticipantsPerTournament: z.coerce.number().optional().default(0),
  completionRate: z.coerce.number().optional().default(0),
  byStatus: z.record(z.string(), z.coerce.number()).optional().default({}),
});

export interface AnalyticsSnapshotContract {
  stats: z.infer<typeof analyticsDashboardStatsSchema> | null;
  engagement: z.infer<typeof engagementDataSchema>[];
  questionAnalytics: z.infer<typeof questionAnalyticsSchema>[];
  questionStats: Record<string, z.infer<typeof questionStatsSchema>>;
  retentionCohorts: z.infer<typeof retentionCohortSchema>[];
  warnings: string[];
}

export type DashboardStatsContract = z.infer<typeof analyticsDashboardStatsSchema>;
export type EngagementDataContract = z.infer<typeof engagementDataSchema>;
export type QuestionAnalyticsContract = z.infer<typeof questionAnalyticsSchema>;
export type QuestionStatsContract = z.infer<typeof questionStatsSchema>;
export type RetentionCohortContract = z.infer<typeof retentionCohortSchema>;
export type TournamentAnalyticsContract = z.infer<typeof tournamentAnalyticsSchema>;
