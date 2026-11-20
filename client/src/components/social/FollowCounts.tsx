import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { usePlayerFollowStore } from '../../stores/playerFollowStore';

export function FollowCounts({ userId, name }: { userId: string; name: string }) {
  const { t, i18n } = useTranslation();
  const state = usePlayerFollowStore();
  const { ownerId, fetchSummary } = state;
  useEffect(() => {
    if (!ownerId) return;
    const refresh = () => { if (!document.hidden) void fetchSummary(userId, true); };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [ownerId, userId, fetchSummary]);
  const summary = state.summaries[userId];
  const error = state.summaryErrors[userId];
  return <div className="follow-counts" aria-busy={!!state.summaryLoading[userId]}>
    {(['followers', 'following'] as const).map(direction => {
      const count = summary ? direction === 'followers' ? summary.followerCount : summary.followingCount : null;
      return <button key={direction} disabled={!summary} onClick={() => void state.openList(userId, direction, name)}
        aria-label={count == null ? t('playerFollows.' + direction) : t('playerFollows.' + direction + 'Count', { count })}>
        <strong>{count == null ? '—' : count.toLocaleString(i18n.language)}</strong><span>{t('playerFollows.' + direction)}</span>
      </button>;
    })}
    {error && <div className="follow-counts__error" data-feedback="notice" role="alert"><span>{t(error === 'unavailable' ? 'playerFollows.errors.unavailable' : 'playerFollows.loadFailed')}</span>
      {error !== 'unavailable' && <button className="duel-text-button" onClick={() => void fetchSummary(userId, true)}>{t('common.retry')}</button>}
    </div>}
  </div>;
}
