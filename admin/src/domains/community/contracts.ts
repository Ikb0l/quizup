import { z } from 'zod';
export const statuses = ['pending', 'published', 'rejected', 'removed', 'all'] as const;
export type QueueStatus = typeof statuses[number];
export const communityImageSchema = z.object({ id: z.string().uuid(), width: z.number().int().min(32).max(1280), height: z.number().int().min(32).max(1280), alt: z.string().max(500) });
const author = z.object({ userId: z.string(), displayName: z.string(), avatarUrl: z.string() });
export const limitsSchema = z.object({ postLength: z.number(), titleLength: z.number(), commentLength: z.number(), trustAgeHours: z.number(), trustMatches: z.number(), postsPerTenMinutes: z.number(), postsPerDay: z.number(), untrustedPostsPerDay: z.number(), commentsPerMinute: z.number(), commentsPerDay: z.number(), untrustedCommentsPerDay: z.number(), reactionsPerMinute: z.number(), reportsPerDay: z.number() });
export const topicSchema = z.object({ id: z.string(), name: z.string(), key: z.string(), active: z.boolean(), communityEnabled: z.boolean(), approvalRequired: z.boolean(), canPost: z.boolean(), revision: z.number() });
export const policySchema = z.object({ enabled: z.boolean(), writeEnabled: z.boolean(), revision: z.number(), limits: limitsSchema, topics: z.array(topicSchema) });
export const overviewSchema = policySchema.omit({ topics: true }).extend({ stats: z.object({ posts: z.number(), comments: z.number(), pending: z.number(), removed: z.number(), restrictions: z.number() }) });
export const itemSchema = z.object({ id: z.string(), contentType: z.enum(['post', 'comment']), postId: z.string().nullish(), topicId: z.string(), topicName: z.string(), authorId: z.string().nullable(), author: author.nullable(), title: z.string(), body: z.string(), images: z.array(communityImageSchema).max(4).default([]), language: z.string(), status: z.enum(['pending', 'published', 'rejected', 'removed', 'deleted']), revision: z.number(), createdAt: z.string(), editedAt: z.string().nullable(), pinned: z.boolean(), locked: z.boolean(), moderationReason: z.string().nullable(), publishedBody: z.string().nullish(), publishedTitle: z.string().nullish(), publishedImages: z.array(communityImageSchema).max(4).default([]), hasPendingRevision: z.boolean() });
export const queueSchema = z.object({ items: z.array(itemSchema), nextCursor: z.string().nullable() });
export const detailSchema = z.object({ item: itemSchema, revisions: z.array(z.object({ revision: z.number(), title: z.string(), body: z.string(), images: z.array(communityImageSchema).max(4).default([]), language: z.string(), createdAt: z.string() })), audit: z.array(z.object({ operation: z.string(), reason: z.string(), createdAt: z.string(), actorId: z.string().nullable() })), reports: z.array(z.object({ id: z.string(), status: z.string(), reasonCode: z.string(), note: z.string(), createdAt: z.string() })) });
export const restrictionSchema = z.object({ userId: z.string(), author: author.nullable(), restricted: z.boolean(), expiresAt: z.string().nullable(), reason: z.string(), trustOverride: z.boolean().nullable(), revision: z.number() });
export const restrictionsSchema = z.object({ items: z.array(restrictionSchema), nextCursor: z.string().nullable() });
export const savedSchema = z.object({ success: z.literal(true), revision: z.number() });
export type CommunityItem = z.infer<typeof itemSchema>;
export type CommunityDetail = z.infer<typeof detailSchema>;
export type CommunityPolicy = z.infer<typeof policySchema>;
export type CommunityTopic = z.infer<typeof topicSchema>;
export type CommunityRestriction = z.infer<typeof restrictionSchema>;
export interface ReadRequest { view: 'overview' | 'queue' | 'detail' | 'policy' | 'restrictions'; status?: QueueStatus; topicId?: string; userId?: string; targetType?: 'post' | 'comment'; targetId?: string; search?: string; cursor?: string; limit?: number }
export interface WriteRequest { operation: 'moderate' | 'policy' | 'topic_policy' | 'restriction' | 'trust' | 'pin' | 'lock'; requestId: string; reason: string; expectedRevision: number; targetType?: 'post' | 'comment'; targetId?: string; userId?: string; topicId?: string; decision?: 'approve' | 'reject' | 'remove' | 'restore'; value?: boolean; enabled?: boolean; writeEnabled?: boolean; limits?: Partial<CommunityPolicy['limits']>; approvalRequired?: boolean; expiresAt?: string | null; trustOverride?: boolean | null }
export type WriteDraft = Omit<WriteRequest, 'requestId' | 'reason'>;
export function moderationDecisions(item: CommunityItem): NonNullable<WriteRequest['decision']>[] {
  if (item.status === 'deleted') return [];
  if (item.hasPendingRevision || item.status === 'pending') return ['approve', 'reject', ...(item.status === 'published' ? ['remove' as const] : [])];
  if (item.status === 'published') return ['remove'];
  return item.status === 'removed' || item.status === 'rejected' ? ['restore'] : [];
}
export function queueFilters(params: URLSearchParams): ReadRequest {
  const status = params.get('status'); const type = params.get('type');
  return { view: 'queue', status: statuses.includes(status as QueueStatus) ? status as QueueStatus : 'pending', ...(type === 'post' || type === 'comment' ? { targetType: type } : {}), ...(params.get('topic') ? { topicId: params.get('topic')! } : {}), ...(params.get('author') ? { userId: params.get('author')! } : {}), ...(params.get('search') ? { search: params.get('search')!.slice(0, 200) } : {}) };
}

export function hasPendingEdit(item: CommunityItem): boolean { return item.status === 'published' && item.hasPendingRevision; }
