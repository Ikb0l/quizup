import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z, type ZodType } from 'zod';
import rpcWithSchema from '../../lib/rpc';
import { useAdminAuthStore } from '../../stores/authStore';
import { SEASONS_QUERY_KEY } from './api';
import { seasonDetailSchema, seasonValidationSchema, type SeasonRules } from './contracts';
import { championshipConfigSchema, type ChampionshipConfig } from './championshipContracts';
import { prepareSeasonOperation, completeSeasonOperation } from './operationIdentity';
import type { SeasonRewardMode } from '../../../../server/src/shared/season-automation';

export const seasonSeriesSchema = z.object({
  id: z.string(), revision: z.number().int(), paused: z.boolean(), status: z.enum(['waiting','preparing','blocked','paused']),
  reason: z.string().nullable(), lastSeasonId: z.string(), pendingSeasonId: z.string().nullable(),
  nextStartsAtMs: z.number().int(), nextEndsAtMs: z.number().int(), timezone: z.string(), nextAttemptAtMs: z.number().int(),
});
export const seasonWorkflowSchema = z.object({
  detail: seasonDetailSchema, rewardMode: z.enum(['automatic','theme','custom']), themeId: z.string().nullable(), recurring: z.boolean(),
  finalConfig: championshipConfigSchema.nullable(), finalRevision: z.number().int(),
  review: z.object({ id: z.string(), revision: z.number().int(), finalRevision: z.number().int(), validation: seasonValidationSchema, expiresAtMs: z.number().int() }).nullable(),
  series: seasonSeriesSchema.nullable(),
  attention: z.object({jobs:z.number().int(),notices:z.number().int(),prizes:z.number().int()}).optional(),
});
export const seasonSetupOptionsSchema = z.object({
  topics: z.array(z.object({ id: z.string(), key: z.string(), label: z.object({ en: z.string(), uz: z.string() }), revision: z.number().int(), scope: z.enum(['global','topic']), questionCount: z.number().int() })),
  banks: z.array(z.object({ key: z.string(), name: z.string(), questionCount: z.number().int() })),
  bankPreferences: z.array(z.object({ topicId: z.string(), bankKey: z.string() })),
  series: z.array(seasonSeriesSchema), serverNowMs: z.number().int(),
});
export type SeasonWorkflow = z.infer<typeof seasonWorkflowSchema>;
export type SeasonSeries = z.infer<typeof seasonSeriesSchema>;
export type SeasonSetupOptions = z.infer<typeof seasonSetupOptionsSchema>;
export interface ReviewSeasonSetup {
  seasonId?: string; expectedRevision: number; expectedFinalRevision: number; rules: SeasonRules;
  finalConfig: ChampionshipConfig | null; rewardMode: SeasonRewardMode; themeId?: string | null; recurring: boolean;
}
async function mutation<T>(endpoint: string, payload: object, schema: ZodType<T>): Promise<T> {
  const actor = useAdminAuthStore.getState().admin?.userId || 'unauthenticated';
  const prepared = prepareSeasonOperation(actor, endpoint, payload);
  const result = await rpcWithSchema(endpoint, prepared.payload, schema, 30_000);
  completeSeasonOperation(prepared.key);
  return result;
}
export const reviewSeasonSetup = (input: ReviewSeasonSetup) => mutation('admin_review_season_setup_v1',input,seasonWorkflowSchema);
export const scheduleSeasonSetup = (input: {seasonId:string;expectedRevision:number;reviewId:string}) => mutation('admin_schedule_season_setup_v1',input,seasonWorkflowSchema);
export const controlSeasonSeries = (input: {seriesId:string;expectedRevision:number;paused:boolean}) => mutation('admin_control_season_series_v1',input,seasonSeriesSchema);
export function useSeasonSetupOptions(enabled = true) {
  const actor = useAdminAuthStore(s => s.admin?.userId || 'unauthenticated');
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY,actor,'setup-options'], queryFn: () => rpcWithSchema('admin_season_setup_options_v1',{},seasonSetupOptionsSchema), enabled, refetchInterval: 30_000 });
}
export function useSeasonWorkflow(seasonId: string, enabled = true) {
  const actor = useAdminAuthStore(s => s.admin?.userId || 'unauthenticated');
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY,actor,'workflow',seasonId], queryFn: () => rpcWithSchema('admin_get_season_workflow_v1',{seasonId},seasonWorkflowSchema), enabled: !!seasonId && enabled, refetchInterval: 30_000 });
}
export function useWorkflowMutation<TVariables,TResult>(fn: (variables:TVariables) => Promise<TResult>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: async () => {
    await Promise.all([client.invalidateQueries({queryKey:SEASONS_QUERY_KEY}), client.invalidateQueries({queryKey:['admin','championships','v1']})]);
  } });
}
