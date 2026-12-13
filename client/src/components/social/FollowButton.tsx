import { useAccent, useChange } from '../../hooks/useAccent';
import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { usePlayerFollowStore } from '../../stores/playerFollowStore';
import { CheckIcon, PlusIcon } from '../ui/Icons';

export function FollowButton({ userId, name }: { userId: string; name: string }) {
  const { t } = useTranslation();
  const state = usePlayerFollowStore();
  const errorId = useId();
  const followRef = useRef<HTMLButtonElement>(null);
  const accent = useAccent();
  useChange(state.ownerId + ':' + userId, state.relations[userId]?.following, previous => {
    if (previous === false && state.relations[userId]?.following) accent(followRef.current);
  });
  const relation = state.relations[userId];
  const { ownerId, fetchSummary } = state;
  useEffect(() => {
    if (ownerId && userId !== ownerId && !relation) void fetchSummary(userId);
  }, [ownerId, userId, relation, fetchSummary]);
  if (userId === ownerId) return <span className="player-follow__self">{t('playerFollows.you')}</span>;
  const error = state.saveErrors[userId];
  const loadError = state.summaryErrors[userId];
  const unavailable = relation?.unavailable || error?.code === 'unavailable';
  const retry = !!error || (!relation && !!loadError);
  const saving = state.pendingUserId === userId;
  const label = t(unavailable ? 'playerFollows.unavailableLabel' : saving ? 'playerFollows.saving' : retry ? 'common.retry'
    : relation?.following ? 'playerFollows.followingState' : 'playerFollows.follow');
  const message = error ? t('playerFollows.errors.' + error.code) : !relation && loadError ? t('playerFollows.loadFailed') : null;
  return <div className="player-follow">
    <button ref={followRef} className={'duel-button player-follow__button' + (relation?.following ? ' player-follow__button--following' : '')}
      aria-label={t('playerFollows.actionName', { action: label, name })}
      title={t(relation?.following ? 'playerFollows.unfollowName' : 'playerFollows.followName', { name })}
      aria-pressed={relation?.following || false} aria-busy={saving} aria-describedby={message ? errorId : undefined}
      disabled={!!state.pendingUserId || !!unavailable || (!relation && !loadError) || !!state.summaryLoading[userId]}
      onClick={() => {
        if (!relation) void fetchSummary(userId, true);
        else void state.setFollowing(userId, error ? error.following : !relation.following);
      }}>
      {!retry && !saving && (relation?.following ? <CheckIcon size={18} /> : <PlusIcon size={18} />)}<span>{label}</span>
    </button>
    {message && <small id={errorId} className="player-follow__error" role="alert">{message}</small>}
  </div>;
}
