import { OperatorFeedback } from '../../lib/errors';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import rpcWithSchema from '../../lib/rpc';
import type { ZodType } from 'zod';
import { overviewSchema, playerSchema, sourcesSchema, resultSchema, previewSchema } from './contracts';


const ERROR_MESSAGES: Record<string, string> = {
  STALE_REVISION: 'This account or configuration changed. Refresh it and create a new preview.',
  PREVIEW_CHANGED: 'The preview no longer matches the account. Refresh and preview the correction again.',
  REQUEST_CONFLICT: 'This request ID was already used for a different change. Refresh before submitting a new operation.',
  INVALID_CATALOGUE: 'Use lowercase version IDs of up to 64 letters, numbers, dots, underscores or hyphens.',
  INVALID_RULES: 'Check the XP limits. Multipliers must be 0.25, 0.5, 0.75 or 1; completion and overall daily limits must be positive.',
  INVALID_THRESHOLDS: 'Existing level thresholds cannot change. New thresholds must increase.',
  INVALID_TRANSLATION: 'Every catalogue label needs nonempty English and Uzbek text, up to 500 characters each.',
  UNSUPPORTED_CATALOGUE_CHANGE: 'This catalogue changes a deployed requirement or identity. Only supported fields can be published.',
  INVALID_CORRECTION: 'A correction needs a current revision, a supported operation and a reason of at least five characters.',
  ALREADY_CORRECTED: 'This source already has a correction. Refresh the player to inspect its receipt.',
  PLAYER_UNAVAILABLE: 'This player has not enrolled in the current progression epoch.',
  SOURCE_UNAVAILABLE: 'This source is unavailable for correction in the current epoch.',
};
async function progressionRpc<T>(name: string, payload: object, schema: ZodType<T>): Promise<T> {
  try { return await rpcWithSchema(name, payload, schema); }
  catch (error) {
    if (error instanceof Error) {
      const code = Object.keys(ERROR_MESSAGES).find(key => error.message.includes(key));
      if (code) throw new OperatorFeedback(ERROR_MESSAGES[code]);
    }
    throw error;
  }
}

export const PROGRESSION_QUERY_KEY = ['admin', 'progression'] as const;
export function useProgressionOverview(enabled = true, diagnosticsCursor?: string) {
  return useQuery({ queryKey: [...PROGRESSION_QUERY_KEY, 'overview', diagnosticsCursor || null], queryFn: () => progressionRpc('admin_progression_overview', { diagnosticsCursor }, overviewSchema), enabled, refetchInterval: 30_000 });
}
export function useProgressionPlayer(userId: string, cursor?: string) {
  return useQuery({ queryKey: [...PROGRESSION_QUERY_KEY, 'player', userId, cursor],
    queryFn: () => progressionRpc('admin_progression_player', { userId, cursor, limit: 20 }, playerSchema), enabled: !!userId });
}
export function useProgressionSources(params: { status?: string; userId?: string; cursor?: string }, enabled = true) {
  return useQuery({ queryKey: [...PROGRESSION_QUERY_KEY, 'sources', params],
    queryFn: () => progressionRpc('admin_progression_sources', { ...params, limit: 25 }, sourcesSchema), enabled, refetchInterval: 15_000 });
}
export async function previewProgression(payload: object) {
  return progressionRpc('admin_progression_preview', payload, previewSchema);
}
export function useProgressionMutation(action: 'draft_save' | 'publish' | 'retry' | 'correct' | 'reconcile') {
  const client = useQueryClient();
  return useMutation({ mutationFn: (payload: object) => progressionRpc(`admin_progression_${action}`, payload, resultSchema),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: PROGRESSION_QUERY_KEY }); } });
}
export function progressionRequestId(): string { return crypto.randomUUID(); }
