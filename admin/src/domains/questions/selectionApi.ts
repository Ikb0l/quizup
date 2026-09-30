import { z } from 'zod';
import rpcWithSchema from '../../lib/rpc';

export const selectionPolicySchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]), historyGames: z.number().int(), maxHistoryQuestions: z.number().int(),
  difficultyWeights: z.array(z.number().int()).length(3), shortage: z.enum(['fresh_first', 'difficulty_first']),
  historyFailure: z.enum(['allow', 'reject']),
});
export type SelectionPolicy = z.infer<typeof selectionPolicySchema>;
const readinessSchema = z.object({
  policy: selectionPolicySchema, expectedPolicy: z.record(z.string(), z.unknown()).nullable(),
  topics: z.array(z.object({ category: z.string(), name: z.string(), revision: z.string(), active: z.number(),
    invalid: z.number(), unique: z.number(), duplicates: z.number(), difficulty: z.array(z.number()), target: z.array(z.number()),
    regulation: z.number(), ready: z.boolean(), overtimeReady: z.boolean(), difficultyReady: z.boolean(),
    historyQuestions: z.number(), freshCapacity: z.boolean() })),
  recent: z.object({ samples: z.coerce.number(), relaxed: z.coerce.number(), degraded: z.coerce.number(),
    shortages: z.coerce.number(), covered: z.coerce.number() }),
});
export async function getSelectionReadiness(category?: string) {
  return (await rpcWithSchema('admin_question_workspace', { action: 'selectionReadiness', category }, z.object({ data: readinessSchema }))).data;
}
export async function saveSelectionPolicy(policy: SelectionPolicy, expectedPolicy: Record<string, unknown> | null) {
  return rpcWithSchema('admin_question_workspace', { action: 'saveSelectionPolicy', policy, expectedPolicy, operationId: crypto.randomUUID() },
    z.object({ data: z.object({ policy: selectionPolicySchema }) }));
}
const activationSchema = z.object({ ready: z.boolean(), activated: z.boolean(), restored: z.boolean(), scopeChanged: z.boolean(), revisions: z.record(z.string(), z.string()),
  topics: z.array(z.object({ category: z.string(), current: z.coerce.number(), staged: z.coerce.number(), invalid: z.coerce.number(), required: z.number(), ready: z.boolean() })) });
export async function getActivationPreview(id: string) {
  return (await rpcWithSchema('admin_question_imports', { action: 'activationPreview', id }, z.object({ data: activationSchema }))).data;
}
export async function activateQuestionBank(id: string, revisions: Record<string, string>, restore: boolean, operationId: string) {
  return rpcWithSchema('admin_question_imports', { action: restore ? 'restoreBank' : 'activate', id, revisions, operationId },
    z.object({ data: z.record(z.string(), z.unknown()) }));
}
