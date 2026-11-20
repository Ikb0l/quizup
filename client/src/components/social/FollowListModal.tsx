import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useDialog } from '../../hooks/useDialog';
import { usePlayerFollowStore } from '../../stores/playerFollowStore';
import { PlayerPortrait } from './SocialUI';
import { FollowButton } from './FollowButton';
import { RefreshIcon, XIcon } from '../ui/Icons';
import { getPlayerHandle } from '../../lib/player-name';

export function FollowListModal({ onOpenPlayer }: { onOpenPlayer: (userId: string) => void }) {
  const { t, i18n } = useTranslation();
  const state = usePlayerFollowStore();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null), closeRef = useRef<HTMLButtonElement>(null);
  useDialog({ open: !!state.listUserId, onClose: state.closeList, dialogRef, initialFocusRef: closeRef });
  if (!state.listUserId) return null;
  const userId = state.listUserId;
  const summary = state.summaries[userId];
  const refresh = () => { void state.fetchList(); void state.fetchSummary(userId, true); };
  return createPortal(<div className="duel arena reference-paper duel-dialog-backdrop follow-backdrop" role="presentation" onClick={state.closeList}>
    <div className="duel-dialog follow-list" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onClick={event => event.stopPropagation()}>
      <header className="duel-dialog__header"><h2 id={titleId}>{state.listName || t('social.people')}</h2>
        <button className="duel-icon-button" ref={closeRef} onClick={state.closeList} aria-label={t('common.close')}><XIcon size={22} /></button>
      </header>
      <div className="follow-list__tabs" role="group" aria-label={t('playerFollows.sections')}>
        {(['followers', 'following'] as const).map(direction => <button key={direction} aria-pressed={state.direction === direction}
          onClick={() => { if (state.direction !== direction) void state.openList(userId, direction, state.listName); }}>
          {t('playerFollows.' + direction)}{summary && <span>{(direction === 'followers' ? summary.followerCount : summary.followingCount).toLocaleString(i18n.language)}</span>}
        </button>)}
      </div>
      <div className="duel-dialog__body">
        <div className="follow-list__toolbar"><span aria-live="polite">{t('playerFollows.playerCount', { count: state.total })}</span>
          <button className="duel-text-button" onClick={refresh} disabled={state.loading || state.loadingMore}><RefreshIcon size={17} />{t('playerFollows.refresh')}</button></div>
        {state.loading ? <p className="follow-list__empty" role="status">{t('common.loading')}</p>
          : state.listError === 'initial' || state.listError === 'unavailable' ? <div className="duel-notice" data-feedback="notice" role="alert">
            {t(state.listError === 'unavailable' ? 'playerFollows.errors.unavailable' : 'playerFollows.listFailed')}
            {state.listError !== 'unavailable' && <button className="duel-text-button" onClick={refresh}>{t('common.retry')}</button>}
          </div> : !state.players.length ? <p className="follow-list__empty" role="status">{t('playerFollows.empty.' + state.direction)}</p>
          : <ul className="follow-list__players">{state.players.map(player => <li key={player.userId}>
            <button className="follow-list__identity" onClick={() => { state.closeList(); onOpenPlayer(player.userId); }}>
              <PlayerPortrait name={player.displayName} src={player.avatarUrl} /><span><strong><bdi dir="auto">{player.displayName}</bdi></strong>{getPlayerHandle(player.username, player.displayName) && <small><bdi dir="auto">@{player.username}</bdi></small>}
                {(state.relations[player.userId]?.followsYou ?? player.followsYou) && <small className="follow-list__follows-you">{t('playerFollows.followsYou')}</small>}
              </span>
            </button>
            <FollowButton userId={player.userId} name={player.displayName} />
          </li>)}</ul>}
        {state.listError === 'more' && <p className="duel-notice" data-feedback="notice" role="alert">{t('playerFollows.listFailed')}</p>}
        {state.nextCursor && <button className="duel-button duel-button--secondary duel-button--wide" disabled={state.loading || state.loadingMore}
          onClick={() => void state.fetchList(true)}>{t(state.loadingMore ? 'common.loading' : state.listError === 'more' ? 'common.retry' : 'playerFollows.loadMore')}</button>}
      </div>
    </div>
  </div>, document.body);
}
