import { questionImageSchema } from '../questions/contracts';
import { communityImageSchema } from '../community/contracts';
import { z } from 'zod';

export const reportStatusSchema = z.enum(['pending', 'reviewing', 'resolved', 'dismissed']);
export const reportSchema = z.object({
  id: z.string(), kind: z.enum(['question', 'player', 'community_post', 'community_comment']), reasonCode: z.string(),
  reasonLabels: z.object({ en: z.string(), uz: z.string() }), note: z.string(), status: reportStatusSchema,
  outcome: z.string(), subject: z.string(), createdAt: z.string(), updatedAt: z.string(),
  messageId: z.string().optional(),
  matchId: z.string().nullable(), questionNumber: z.number().nullable(), reporterName: z.string().optional(),
});
export const reportsPageSchema = z.object({ reports: z.array(reportSchema), total: z.number(), nextCursor: z.string().nullable() });
const identitySchema = z.object({ userId: z.string(), username: z.string(), displayName: z.string() });
const reportedStickerSchema = z.object({ id: z.string(), version: z.number().int().positive(), pack: z.string(),
  assetPath: z.string().regex(/^\/stickers\/[a-z0-9/-]+\.png$/), description: z.object({ en: z.string(), uz: z.string() }),
  width: z.number().int().min(1).max(512), height: z.number().int().min(1).max(512) });
const reportedMessageSchema = z.object({ id: z.string(), conversationId: z.string(), sequence: z.number(),
  sender: identitySchema, body: z.string(), createdAt: z.string(), kind: z.enum(['text', 'sticker']).optional(),
  sticker: reportedStickerSchema.nullable().optional(), deletedAt: z.string().nullable().optional(), editedAt: z.string().nullable().optional(),
  reactions: z.array(z.object({ userId: z.string(), displayName: z.string(), emoji: z.string().max(64), version: z.number().int() })).max(2).optional() });
export const reportDetailSchema = reportSchema.extend({
  internalNote: z.string(), version: z.number(), reporterId: z.string().nullable(), targetUserId: z.string().nullable(), reviewedBy: z.string().nullable(),
  context: z.object({
    community: z.object({ postId: z.string(), commentId: z.string().nullish(), topicName: z.string(), title: z.string(), body: z.string(), images: z.array(communityImageSchema).max(4).default([]), revision: z.number(), authorId: z.string().nullable(), authorName: z.string() }).optional(),
    schemaVersion: z.number(), reporter: identitySchema, target: identitySchema.optional(),
    message: reportedMessageSchema.optional(), messages: z.array(reportedMessageSchema).max(5).optional(),
    match: z.object({ matchId: z.string(), category: z.string(), timestamp: z.number(),
      opponentName: z.string(), playerScore: z.number().optional(), opponentScore: z.number().optional(),
    }).passthrough().optional(),
    question: z.object({ questionId: z.string(), questionNumber: z.number(), questionText: z.string(),
      options: z.array(z.string()), correctIndex: z.number(), myAnswerIndex: z.number().nullable(), myCorrect: z.boolean(),
      explanation: z.string().optional(), passage: z.string().optional(),
      image: questionImageSchema.nullable().optional(),
    }).passthrough().optional(),
  }),
});
export const reportReasonSchema = z.object({ kind: z.enum(['question', 'player', 'community_post', 'community_comment']), code: z.string(),
  labelEn: z.string(), labelUz: z.string(), enabled: z.boolean(), sortOrder: z.number(), version: z.number() });
export const reportReasonsSchema = z.object({ reasons: z.array(reportReasonSchema) });
export const reportSavedSchema = z.object({ success: z.literal(true) });
export type ReportStatus = z.infer<typeof reportStatusSchema>;
export type ModerationReport = z.infer<typeof reportSchema>;
export type ReportDetail = z.infer<typeof reportDetailSchema>;
export type ReportedMessage = z.infer<typeof reportedMessageSchema>;
export type ReportReason = z.infer<typeof reportReasonSchema>;
export const statusLabels: Record<ReportStatus, string> = { pending: 'Received', reviewing: 'Under review', resolved: 'Resolved', dismissed: 'Closed' };
export const outcomeLabels: Record<string, string> = { corrected: 'Question corrected', action_taken: 'Action taken',
  no_violation: 'No issue requiring action', insufficient_evidence: 'Insufficient information', duplicate: 'Handled in another report' };

export const reportKindLabels: Record<ModerationReport['kind'], string> = { question: 'Question', player: 'Player', community_post: 'Community post', community_comment: 'Community comment' };
