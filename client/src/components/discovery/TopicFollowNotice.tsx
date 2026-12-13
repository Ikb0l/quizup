import { useTranslation } from 'react-i18next';
import { useTopicFollowStore } from '../../stores/topicFollowStore';
import { useCategoryStore } from '../../stores/categoryStore';

export function TopicFollowNotice({ topicId, className = 'discovery-notice' }: { topicId?: string; className?: string }) {
  const { t } = useTranslation();
  const state = useTopicFollowStore();
  const failed = state.failedChanges.find(item => !topicId || item.topicId === topicId);
  const name = useCategoryStore(s => failed && s.categories.find(topic => topic.id === failed.topicId)?.name);
  if (!failed && !state.error) return null;
  return <p className={className} data-feedback="notice" role="alert">
    {failed ? t(failed.following ? 'discovery.cannotFollow' : 'discovery.cannotUnfollow', { name: name || failed.topicId })
      : t('discovery.followError')}{' '}
    <button type="button" disabled={state.loading || state.pending.length > 0} onClick={() => void state.retry(failed?.topicId)}>
      {t('common.retry')}
    </button>
  </p>;
}
