/** Community v1 RPC contract. All IDs are UUIDs; dates are ISO timestamps. */
export type CommunityReaction = 'like' | 'helpful' | 'celebrate';
export type CommunityStatus = 'pending' | 'published' | 'rejected' | 'removed' | 'deleted';
export type CommunityScope = 'following' | 'discover' | 'topic' | 'profile' | 'saved' | 'mine';
export interface CommunityImage { id: string; width: number; height: number; alt: string }
export interface CommunityAuthor { userId: string; displayName: string; avatarUrl: string; following?: boolean }
export interface CommunityTopic {
  id: string; name: string; key: string; active: boolean; communityEnabled: boolean;
  approvalRequired: boolean; canPost: boolean; revision: number;
  followable?: boolean; categoryType?: 'normal' | 'vocabulary'; parentId?: string | null;
}
export interface CommunityLimits { postLength: number; titleLength: number; commentLength: number; trustAgeHours: number; trustMatches: number; postsPerTenMinutes: number; postsPerDay: number; untrustedPostsPerDay: number; commentsPerMinute: number; commentsPerDay: number; untrustedCommentsPerDay: number; reactionsPerMinute: number; reportsPerDay: number }
export interface CommunityConfig { enabled: boolean; writeEnabled: boolean; revision: number; limits: CommunityLimits; topics: CommunityTopic[]; actor: { trusted: boolean; canWrite: boolean; restriction: string | null } }
export interface CommunityPost {
 id: string; topicId: string; topicName: string; authorId: string; author: CommunityAuthor | null;
 title: string; body: string; images?: CommunityImage[]; language: 'en' | 'uz' | 'und'; status: CommunityStatus; revision: number;
 createdAt: string; publishedAt: string | null; editedAt: string | null; pinned: boolean; locked: boolean;
 reactionCounts: Record<CommunityReaction, number>; myReaction: CommunityReaction | null; commentCount: number; bookmarked: boolean;
 canEdit: boolean; canDelete: boolean; canInteract: boolean; pendingRevision?: { title: string; body: string; language: string; images?: CommunityImage[] } | null; moderationReason?: string | null;
}
export interface CommunityComment {
 id: string; postId: string; rootId: string | null; replyToId: string | null; authorId: string | null; author: CommunityAuthor | null;
 body: string; status: CommunityStatus; revision: number; createdAt: string; editedAt: string | null; tombstone: boolean;
 reactionCounts: Record<CommunityReaction, number>; myReaction: CommunityReaction | null; replyCount: number;
 canEdit: boolean; canDelete: boolean; canInteract: boolean; pendingRevision?: { body: string } | null; moderationReason?: string | null;
}
export interface CommunityPage<T> { items: T[]; nextCursor: string | null }
export interface CommunityFeed extends CommunityPage<CommunityPost> { pinned: CommunityPost[]; snapshot: string }
export interface CommunityPreferences { revision: number; discoverable: boolean; publicTopicIds: string[]; followedTopicIds: string[]; onboardingComplete: boolean; notifications: { comments: boolean; replies: boolean; moderation: boolean }; mutedAuthors: { id: string; name: string }[]; mutedTopics: { id: string; name: string }[]; hiddenPosts: { id: string; title: string }[] }
export interface CommunityDiscovery { topics: { id: string; name: string; reason: 'related' | 'active' | 'played' | 'explore'; postCount: number }[]; players: { author: CommunityAuthor; sharedTopics: { id: string; name: string }[] }[] }
export interface CommunityReadRequest { view: 'config' | 'feed' | 'post' | 'comments' | 'preferences' | 'discover'; scope?: CommunityScope; topicId?: string; userId?: string; postId?: string; rootId?: string | null; anchorId?: string; cursor?: string | null; limit?: number; search?: string; language?: 'en' | 'uz' | 'und' | 'all' }
export type CommunityOperation = 'post_create' | 'post_edit' | 'post_delete' | 'comment_create' | 'comment_edit' | 'comment_delete' | 'reaction' | 'bookmark' | 'hide' | 'mute_author' | 'mute_topic' | 'preferences' | 'report';
export interface CommunityWriteRequest {
 operation: CommunityOperation; requestId: string; expectedRevision?: number; targetId?: string; targetType?: 'post' | 'comment';
 topicId?: string; postId?: string; replyToId?: string | null; title?: string; body?: string; language?: 'en' | 'uz' | 'und';
 images?: { id: string; alt: string }[];
 reaction?: CommunityReaction | null; value?: boolean; discoverable?: boolean; publicTopicIds?: string[]; followTopicIds?: string[];
 onboardingComplete?: boolean; notifications?: { comments: boolean; replies: boolean; moderation: boolean }; reasonCode?: string; note?: string;
}
export interface CommunityInteraction { myReaction: CommunityReaction | null; reactionCounts: Record<CommunityReaction, number>; bookmarked?: boolean }
export interface CommunityWriteResult { success: true; id?: string; revision?: number; status?: CommunityStatus; reportId?: string; interaction?: CommunityInteraction }
