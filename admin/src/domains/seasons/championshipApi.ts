import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ZodType } from 'zod';
import rpcWithSchema from '../../lib/rpc';
import { useAdminAuthStore } from '../../stores/authStore';
import { prepareSeasonOperation, completeSeasonOperation } from './operationIdentity';
import { SEASONS_QUERY_KEY } from './api';
import {
  championshipDetailSchema, championshipCandidatesSchema, championshipResultsSchema,
  championshipFulfillmentsSchema, championshipAuditSchema,
  type ChampionshipConfig, type ChampionshipOperation, type ChampionshipResultInput,
  type ChampionshipReview, type ChampionshipInvitation,
} from './championshipContracts';

export const CHAMPIONSHIP_QUERY_KEY = ['admin', 'championships', 'v1'] as const;
async function write<T>(endpoint: string, payload: object, schema: ZodType<T>): Promise<T> {
  const actor = useAdminAuthStore.getState().admin?.userId || 'unauthenticated';
  const operation = prepareSeasonOperation(actor, endpoint, payload);
  const result = await rpcWithSchema(endpoint, operation.payload, schema, 30_000);
  completeSeasonOperation(operation.key);
  return result;
}
type Write = { seasonId: string; expectedRevision: number; reason: string };
export const fetchChampionship = (seasonId: string) => rpcWithSchema('admin_get_season_championship_v1', { seasonId }, championshipDetailSchema);
export const saveChampionship = (payload: Write & { config: ChampionshipConfig }) => write('admin_save_season_championship_v1', payload, championshipDetailSchema);
export const operateChampionship = (payload: Write & { operation: ChampionshipOperation; expectedSourceRevision?: number; results?: ChampionshipResultInput[] }) => write('admin_operate_season_championship_v1', payload, championshipDetailSchema);
export const reviewChampionshipCandidate = (payload: Write & { userId: string; decision: 'verified' | 'disqualified' }) => write('admin_review_season_championship_candidate_v1', payload, championshipDetailSchema);
export const checkInChampionshipCandidate = (payload: Write & { userId: string }) => write('admin_check_in_season_championship_v1', payload, championshipDetailSchema);
export const recordChampionshipFulfillment = (payload: Write & { fulfillmentId: string; state: 'fulfilled' | 'unclaimed' }) => write('admin_record_season_championship_fulfillment_v1', payload, championshipDetailSchema);

function useActor() { return useAdminAuthStore(s => s.admin?.userId || 'unauthenticated'); }
export function useChampionship(seasonId: string, enabled = true) {
  const actor = useActor();
  return useQuery({ queryKey: [...CHAMPIONSHIP_QUERY_KEY, actor, seasonId, 'detail'], queryFn: () => fetchChampionship(seasonId), enabled: !!seasonId && enabled, refetchInterval: 30_000 });
}
export function useChampionshipCandidates(seasonId: string, filters: { cursor?: string; review?: ChampionshipReview; invitation?: ChampionshipInvitation }, enabled: boolean) {
  const actor = useActor();
  return useQuery({ queryKey: [...CHAMPIONSHIP_QUERY_KEY, actor, seasonId, 'candidates', filters], queryFn: () => rpcWithSchema('admin_list_season_championship_candidates_v1', { seasonId, ...filters, limit: 50 }, championshipCandidatesSchema), enabled });
}
export function useChampionshipResults(seasonId: string, cursor?: string, enabled = true) {
  const actor = useActor();
  return useQuery({ queryKey: [...CHAMPIONSHIP_QUERY_KEY, actor, seasonId, 'results', cursor], queryFn: () => rpcWithSchema('list_season_championship_results_v1', { seasonId, cursor, limit: 100 }, championshipResultsSchema), enabled });
}
export function useChampionshipFinishers(seasonId: string, enabled: boolean) {
  const actor = useActor();
  return useQuery({ queryKey: [...CHAMPIONSHIP_QUERY_KEY, actor, seasonId, 'finishers'], enabled, queryFn: async () => {
    const candidates: import('./championshipContracts').ChampionshipCandidate[] = [];
    const visited = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await rpcWithSchema('admin_list_season_championship_candidates_v1', { seasonId, cursor, invitation: 'checked_in', limit: 100 }, championshipCandidatesSchema);
      candidates.push(...page.candidates);
      cursor = page.nextCursor || undefined;
      if (cursor && visited.has(cursor)) throw new Error('The entrant list changed while loading. Refresh and try again.');
      if (cursor) visited.add(cursor);
    } while (cursor);
    return candidates;
  } });
}
export function useChampionshipFulfillments(seasonId: string, cursor?: string, enabled = true) {
  const actor = useActor();
  return useQuery({ queryKey: [...CHAMPIONSHIP_QUERY_KEY, actor, seasonId, 'fulfillments', cursor], queryFn: () => rpcWithSchema('admin_list_season_championship_fulfillments_v1', { seasonId, cursor, limit: 50 }, championshipFulfillmentsSchema), enabled });
}
export function useChampionshipAudit(seasonId: string, cursor?: string, enabled = true) {
  const actor = useActor();
  return useQuery({ queryKey: [...CHAMPIONSHIP_QUERY_KEY, actor, seasonId, 'audit', cursor], queryFn: () => rpcWithSchema('admin_list_season_championship_audit_v1', { seasonId, cursor, limit: 25 }, championshipAuditSchema), enabled });
}
export function useChampionshipMutation<T>(mutationFn: (payload: T) => ReturnType<typeof fetchChampionship>) {
  const cache = useQueryClient();
  return useMutation({ mutationFn, onSuccess: async () => {
    await Promise.all([
      cache.invalidateQueries({ queryKey: CHAMPIONSHIP_QUERY_KEY }),
      cache.invalidateQueries({ queryKey: SEASONS_QUERY_KEY }),
    ]);
  } });
}
