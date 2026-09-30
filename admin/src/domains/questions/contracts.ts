import { z } from 'zod';

export const questionDifficultySchema = z.enum(['easy', 'medium', 'hard']);
export const questionTypeSchema = z.enum(['mcq', 'true_false', 'true_false_not_given', 'heading_match']);

export const questionImageSchema = z.object({
  id: z.string().uuid(), width: z.number().int(), height: z.number().int(), alt: z.string(),
  essential: z.boolean().optional().default(false),
  dataUrl: z.string().optional(), // Portable JSON exports include the asset bytes.
});
export type QuestionImage = z.infer<typeof questionImageSchema>;

export const questionSchema = z.object({
  id: z.string(),
  revision: z.coerce.number().int().optional().default(1),
  category: z.string(),
  familyKey: z.string().optional(), learningObjective: z.string().optional(), optionOrder: z.enum(['shuffle','fixed']).optional(),
  difficulty: questionDifficultySchema,
  questionText: z.string(),
  passageText: z.string().optional().default(''),
  image: questionImageSchema.nullable().optional(),
  options: z.array(z.string()),
  questionType: questionTypeSchema.optional().default('mcq'),
  correctIndex: z.coerce.number(),
  // Historical questions may have no explanation; keep edit/preview fields as strings.
  explanation: z.string().nullish().transform(value => value ?? ''),
  sourceReference: z.string().nullable().optional(),
  timesShown: z.coerce.number(),
  timesCorrect: z.coerce.number(),
  averageAnswerTimeMs: z.coerce.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  isActive: z.boolean(),
});

export const questionsListResponseSchema = z.object({
  items: z.array(questionSchema),
  total: z.coerce.number(),
  page: z.coerce.number(),
  pageSize: z.coerce.number(),
  totalPages: z.coerce.number(),
});

export const questionMutationSuccessSchema = z.object({
  success: z.boolean(),
});

export const questionBulkDeleteResponseSchema = questionMutationSuccessSchema.extend({
  deletedCount: z.coerce.number().optional().default(0),
});

export const questionDetailResponseSchema = z.object({
  question: questionSchema,
});

export const questionImportResultSchema = z.object({
  imported: z.coerce.number(),
  skipped: z.coerce.number().optional(),
  errors: z.array(z.string()),
});

export const questionExportItemSchema = z.object({
  id: z.string().optional(), revision: z.coerce.number().optional(), isActive: z.boolean().optional().default(true),
  category: z.string(),
  familyKey: z.string().optional(), learningObjective: z.string().optional(), optionOrder: z.enum(['shuffle','fixed']).optional(),
  difficulty: questionDifficultySchema,
  questionText: z.string(),
  passageText: z.string().optional().default(''),
  image: questionImageSchema.nullable().optional(),
  options: z.array(z.string()),
  correctIndex: z.coerce.number(),
  questionType: questionTypeSchema.optional().default('mcq'),
  explanation: z.string().nullable().optional(),
  sourceReference: z.string().nullable().optional(),
});

export const questionsExportResponseSchema = z.object({
  hasMore: z.boolean().optional().default(false), nextOffset: z.coerce.number().optional().default(0), categories: z.array(z.record(z.string(),z.unknown())).optional().default([]),
  questions: z.array(questionExportItemSchema),
  total: z.coerce.number(),
  errors: z.array(z.string()).optional().default([]),
});

export type QuestionContract = z.infer<typeof questionSchema>;
export type QuestionsListResponse = z.infer<typeof questionsListResponseSchema>;
export type QuestionImportResult = z.infer<typeof questionImportResultSchema>;
export type QuestionsExportResponse = z.infer<typeof questionsExportResponseSchema>;
export type QuestionDetailResponse = z.infer<typeof questionDetailResponseSchema>;
export type QuestionBulkDeleteResponse = z.infer<typeof questionBulkDeleteResponseSchema>;
