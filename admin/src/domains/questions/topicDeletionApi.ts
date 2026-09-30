import { z } from 'zod';
import rpcWithSchema from '../../lib/rpc';

const topicSchema = z.object({ category: z.string(), name: z.string(), activeCount: z.coerce.number().int().nonnegative() });
const previewSchema = z.object({
  category: z.string(), name: z.string(), includeSubtopics: z.boolean(), revision: z.string(),
  activeCount: z.coerce.number().int().nonnegative(), inactiveCount: z.coerce.number().int().nonnegative(),
  topics: z.array(topicSchema),
});
export type TopicDeletionPreview = z.infer<typeof previewSchema>;

export async function previewTopicDeletion(category: string, includeSubtopics: boolean) {
  return (await rpcWithSchema('admin_question_workspace', { action: 'previewTopicDeletion', category, includeSubtopics },
    z.object({ data: previewSchema }))).data;
}

export async function deleteTopicQuestions(review: TopicDeletionPreview, confirmation: string, operationId: string) {
  return (await rpcWithSchema('admin_question_workspace', {
    action: 'deleteTopicQuestions', category: review.category, includeSubtopics: review.includeSubtopics,
    revision: review.revision, confirmation, operationId,
  }, z.object({ data: z.object({ deletedCount: z.coerce.number().int().nonnegative(), topics: z.array(topicSchema) }) }))).data;
}
