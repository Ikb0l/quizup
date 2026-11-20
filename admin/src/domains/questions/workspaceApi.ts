import { z } from 'zod';
import rpcWithSchema from '../../lib/rpc';
import { isTransientImportError, retryImportWrite } from './importRequests';

export const draftSchema = z.object({
  id: z.string(),
  question_id: z.string().nullable(),
  base_revision: z.coerce.number(),
  revision: z.coerce.number(),
  content: z.record(z.string(), z.unknown()),
  published_revision: z.coerce.number().nullable(),
  updated_at: z.string(),
});
export type QuestionDraft = z.infer<typeof draftSchema>;
export const importSchema = z.object({
  id: z.string(),
  name: z.string(),
  source_hash: z.string(),
  status: z.enum(['uploading', 'ready', 'published', 'cancelled']),
  revision: z.coerce.number(),
  expected_rows: z.coerce.number(),
  received_rows: z.coerce.number(),
  valid_rows: z.coerce.number(),
  invalid_rows: z.coerce.number(),
  imported_rows: z.coerce.number(),
  skipped_rows: z.coerce.number(),
  metadata: z.record(z.string(), z.unknown()),
  created_at: z.string(),
});
export type QuestionImport = z.infer<typeof importSchema>;
const rowSchema = z.object({
  row: z.coerce.number(),
  content: z.record(z.string(), z.unknown()).nullable(),
  error: z.string().nullable(),
});
export type ImportRow = z.infer<typeof rowSchema>;
async function call<T>(
  rpc: string,
  payload: object,
  schema: z.ZodType<T>,
  timeoutMs?: number,
): Promise<T> {
  const response = await rpcWithSchema(
    rpc,
    payload,
    z.object({ data: schema }),
    timeoutMs,
  );
  return response.data;
}
export const listDrafts = () =>
  call('admin_question_workspace', { action: 'list' }, z.array(draftSchema));
export const listDraftPage = (cursor: string | null) =>
  call('admin_question_workspace', { action: 'listPage', cursor, limit: 50 },
    z.object({ items: z.array(draftSchema), nextCursor: z.string().nullable() }));
export const getDraft = (id: string) =>
  call('admin_question_workspace', { action: 'get', id }, draftSchema);
export const saveDraft = (input: {
  id: string;
  questionId?: string | null;
  expectedRevision: number;
  baseRevision: number;
  content: Record<string, unknown>;
}) =>
  call('admin_question_workspace', { action: 'save', ...input }, draftSchema);
export const publishDraft = (draft: QuestionDraft) =>
  call(
    'admin_question_workspace',
    { action: 'publish', id: draft.id, expectedRevision: draft.revision },
    draftSchema
  );
export const discardDraft = (draft: QuestionDraft) =>
  call(
    'admin_question_workspace',
    { action: 'discard', id: draft.id, expectedRevision: draft.revision },
    z.object({ success: z.boolean() })
  );
export const getQuestionHistory = (questionId: string) =>
  call(
    'admin_question_workspace',
    { action: 'history', questionId },
    z.array(
      z.object({
        revision: z.coerce.number(),
        createdAt: z.string(),
        content: z.record(z.string(), z.unknown()),
      })
    )
  );
export const getQuestionHistoryPage = (questionId: string, cursor: string | null) =>
  call('admin_question_workspace', { action: 'historyPage', questionId, cursor, limit: 50 },
    z.object({ items: z.array(z.object({
      revision: z.coerce.number(), createdAt: z.string(), content: z.record(z.string(), z.unknown()),
    })), nextCursor: z.string().nullable() }));
export const listImports = () =>
  call('admin_question_imports', { action: 'list' }, z.array(importSchema));
export const listImportPage = (cursor: string | null) =>
  call('admin_question_imports', { action: 'listPage', cursor, limit: 50 },
    z.object({ items: z.array(importSchema), nextCursor: z.string().nullable() }));
export const getImport = (id: string) =>
  call('admin_question_imports', { action: 'get', id }, importSchema);
export const createImport = (input: {
  id: string;
  name: string;
  sourceHash: string;
  count: number;
  metadata: Record<string, unknown>;
}) =>
  retryImportWrite(() => call('admin_question_imports', { action: 'create', ...input }, importSchema));
export const uploadImportRows = (
  id: string,
  rows: Array<{ row: number; content: unknown }>
) =>
  retryImportWrite(() => call('admin_question_imports', { action: 'upload', id, rows }, importSchema));
export const getImportRows = (id: string, offset = 0, errorsOnly = false) =>
  call(
    'admin_question_imports',
    { action: 'rows', id, offset, errorsOnly },
    z.array(rowSchema)
  );
export const reviewBackupSettings = (job: QuestionImport, tournamentOnly: boolean, ratingPolicy: string) =>
  call('admin_question_imports', {action:'reviewBackupSettings',id:job.id,expectedRevision:job.revision,tournamentOnly,ratingPolicy},importSchema);
export const cancelImport = (id: string) =>
  call('admin_question_imports', { action: 'cancel', id }, importSchema);
export const publishImport = (job: QuestionImport, allowPartial: boolean) =>
  retryImportWrite(async () => {
    try {
      return await call('admin_question_imports', {
        action: 'publish', id: job.id, expectedRevision: job.revision, allowPartial,
      }, importSchema, 120000);
    } catch (error) {
      if (isTransientImportError(error)) {
        // A timeout does not prove the transaction failed. Read its saved
        // result first so a lost success response does not look like failure.
        try {
          const saved = await getImport(job.id);
          if (saved.status === 'published') return saved;
        } catch { /* Retry the same publication if readback is unavailable. */ }
      }
      throw error;
    }
  });

export function downloadJson(name: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const setQuestionPublication = (
  selection: Array<{ id: string; revision: number }>,
  isActive: boolean
) =>
  call(
    'admin_question_workspace',
    { action: 'setPublication', selection, isActive },
    z.object({ count: z.coerce.number() })
  );
