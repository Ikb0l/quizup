import type { SeasonControlUpdate } from '../../../../server/src/shared/seasons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z, type ZodType } from 'zod';
import rpcWithSchema from '../../lib/rpc';
import { useAdminAuthStore } from '../../stores/authStore';
import { prepareSeasonOperation, completeSeasonOperation } from './operationIdentity';
import { seasonControlAuditPageSchema, seasonControlSchema, seasonListSchema, seasonDetailSchema, seasonValidationSchema, seasonPreviewSchema, caseSchema, jobSchema, auditSchema, standingSchema, participantDetailSchema, type SeasonRules, type SeasonOperationRequest } from './contracts';
export const SEASONS_QUERY_KEY = ['admin', 'seasons', 'v2'] as const;
function actor() { return useAdminAuthStore.getState().admin?.userId || 'unauthenticated'; }
async function mutation<T>(endpoint: string, payload: object, schema: ZodType<T>): Promise<T> {
  const prepared = prepareSeasonOperation(actor(), endpoint, payload);
  const result = await rpcWithSchema(endpoint, prepared.payload, schema, 30_000);
  completeSeasonOperation(prepared.key);
  return result;
}
export interface SaveSeasonInput { seasonId?: string; expectedRevision: number; rules: SeasonRules; duplicateFromId?: string }
export const fetchSeason = (seasonId: string) => rpcWithSchema('admin_get_season_v2', { seasonId }, seasonDetailSchema);
export const saveSeason = (payload: SaveSeasonInput) => mutation('admin_save_season_v2', payload, seasonDetailSchema);
export const previewSeason = (seasonId: string, expectedRevision: number) => rpcWithSchema('admin_preview_season_v2', { seasonId, expectedRevision }, seasonPreviewSchema);
export const validateSeason = (seasonId: string, expectedRevision: number) => rpcWithSchema('admin_validate_season_v2', { seasonId, expectedRevision }, seasonValidationSchema);
export const publishSeason = (payload: { seasonId: string; expectedRevision: number; previewId: string; reason?: string }) => mutation('admin_publish_season_v2', payload, seasonDetailSchema);
export const operateSeason = (payload: Omit<SeasonOperationRequest, 'operationId'>) => mutation('admin_season_operation_v2', payload, seasonDetailSchema);
function useActor() { return useAdminAuthStore(s => s.admin?.userId || 'unauthenticated'); }
export function useSeasonsQuery(params: { cursor?: string; states?: string[]; search?: string }, enabled = true) {
  const user = useActor();
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY, user, 'list', params], queryFn: () => rpcWithSchema('admin_list_seasons_v2', { ...params, limit: 30 }, seasonListSchema), enabled });
}
export function useSeasonQuery(seasonId: string, enabled = true) {
  const user = useActor();
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY, user, 'detail', seasonId], queryFn: () => fetchSeason(seasonId), enabled: !!seasonId && enabled, refetchInterval: 30_000 });
}
export function useSeasonMutation<TVariables, TResult>(fn: (variables: TVariables) => Promise<TResult>) {
  const client = useQueryClient();
  return useMutation({ mutationFn: (variables: TVariables) => fn(variables), onSuccess: async () => { await client.invalidateQueries({ queryKey: SEASONS_QUERY_KEY }); } });
}
export const casesPageSchema = z.object({ cases: z.array(caseSchema), nextCursor: z.string().nullable() });
export const participantsPageSchema = z.object({ participants: z.array(standingSchema), nextCursor: z.string().nullable() });
export const jobsPageSchema = z.object({ jobs: z.array(jobSchema), nextCursor: z.string().nullable() });
export const auditPageSchema = z.object({ audit: z.array(auditSchema), nextCursor: z.string().nullable() });
export function useSeasonCases(seasonId: string, state?: string, cursor?: string, enabled = true) {
  const user = useActor();
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY, user, seasonId, 'cases', state, cursor], queryFn: () => rpcWithSchema('admin_list_season_cases_v2', { seasonId, state, cursor, limit: 25 }, casesPageSchema), enabled: !!seasonId && enabled });
}
export function useSeasonParticipants(seasonId: string, userId: string, cursor?: string) {
  const user = useActor();
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY, user, seasonId, 'participants', userId, cursor], queryFn: () => rpcWithSchema('admin_list_season_participants_v2', { seasonId, userId: userId || undefined, cursor, limit: 25 }, participantsPageSchema), enabled: !!seasonId });
}
export function useSeasonParticipant(seasonId: string, userId: string, cursor?: string, enabled = true) {
  const user = useActor();
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY, user, seasonId, 'participant', userId, cursor], queryFn: () => rpcWithSchema('admin_get_season_participant_v2', { seasonId, userId, cursor }, participantDetailSchema), enabled: !!seasonId && !!userId && enabled });
}
export function useSeasonJobs(seasonId: string, cursor?: string) {
  const user = useActor();
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY, user, seasonId, 'jobs', cursor], queryFn: () => rpcWithSchema('admin_get_season_job_v2', { seasonId, cursor, limit: 25 }, jobsPageSchema), enabled: !!seasonId, refetchInterval: 15_000 });
}
export function useSeasonAudit(seasonId: string, cursor?: string, enabled = true) {
  const user = useActor();
  return useQuery({ queryKey: [...SEASONS_QUERY_KEY, user, seasonId, 'audit', cursor], queryFn: () => rpcWithSchema('admin_list_season_audit_v2', { seasonId, cursor, limit: 25 }, auditPageSchema), enabled: !!seasonId && enabled });
}
export const reviewSeasonCase = (payload: { seasonId: string; caseId: string; expectedRevision: number; decision: 'release' | 'disqualify' | 'exclude'; reason: string }) => mutation('admin_review_season_case_v2', payload, seasonDetailSchema);
export const createSeasonCase = (payload: { seasonId: string; expectedRevision: number; userId?: string; matchId?: string; reason: string; evidence: string[] }) => mutation('admin_create_season_case_v2', payload, seasonDetailSchema);
export function useSeasonControl() {
  const user = useActor();
  return useQuery({queryKey:[...SEASONS_QUERY_KEY,user,'control'],queryFn:()=>rpcWithSchema('admin_get_season_control_v2',{},seasonControlSchema),refetchInterval:30_000});
}
export const updateSeasonControl = (payload: Omit<SeasonControlUpdate,'operationId'>) => mutation('admin_update_season_control_v2',payload,seasonControlSchema);
export function useSeasonControlAudit(cursor?:string) {
  const user=useActor();
  return useQuery({queryKey:[...SEASONS_QUERY_KEY,user,'control-audit',cursor],queryFn:()=>rpcWithSchema('admin_list_season_control_audit_v2',{cursor,limit:25},seasonControlAuditPageSchema)});
}
