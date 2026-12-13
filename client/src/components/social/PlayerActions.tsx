import { playerErrorText } from '../../lib/player-feedback';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFriendsStore } from '../../stores/friendsStore';
import { useGameStore } from '../../stores/gameStore';
import { useCategoryStore } from '../../stores/categoryStore';
import { PlayerChallenge } from './PlayerChallenge';
import { SocialDialog } from './SocialUI';
import { PlayIcon, CheckIcon, MoreIcon } from '../ui/Icons';
import { useReportStore } from '../../stores/reportStore';
import { FollowButton } from './FollowButton';
import { openMessages } from '../../lib/chat-navigation';
import { MessageIcon } from '../ui/Icons';
import { openSavedChallenge } from '../../lib/saved-challenges';

export interface SocialPlayer {
  id: string;
  displayName: string;
  avatarUrl?: string;
}
export function PlayerActions({
  player,
  onChanged,
  onAccepted,
  compact = false,
  referenceLayout = false,
}: {
  player: SocialPlayer;
  onChanged?: () => void;
  onAccepted?: (id: string) => void;
  compact?: boolean;
  referenceLayout?: boolean;
}) {
  const { t } = useTranslation();
  const friends = useFriendsStore();
  const phase = useGameStore((s) => s.phase);
  const fetchCategories = useCategoryStore((s) => s.fetchCategories);
  const [challenge, setChallenge] = useState(false);
  const [menu, setMenu] = useState<'menu' | 'remove' | 'block' | null>(null);
  const [busy, setBusy] = useState(false);
  const friend = friends.friends.find((f) => f.id === player.id);
  const incoming = friends.incomingRequests.some((r) => r.userId === player.id);
  const outgoing = friends.outgoingRequests.some((r) => r.userId === player.id);
  const pending = friends.hasPendingOutgoingChallenge;
  const cooldown = friends.cooldownTargetId === player.id ? friends.cooldownRemainingSeconds || 0 : 0;
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    friends.clearError();
    try {
      await action();
      if (!useFriendsStore.getState().error) {
        setMenu(null);
        onChanged?.();
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={'social-actions' + (compact ? ' social-actions--compact' : '')}>
      {!compact && <FollowButton userId={player.id} name={player.displayName} />}
      {friend && <button className="duel-button duel-button--chat" onClick={() => openMessages(player.id)}>
        <MessageIcon size={18} />{t(referenceLayout ? 'reference.chat' : 'chat.message')}
      </button>}
      {friend ? (
        <button
          className="duel-button duel-button--play"
          disabled={
            busy || !['idle', 'selecting'].includes(phase)
          }
          onClick={() => {
            void fetchCategories();
            setChallenge(true);
          }}
        >
          <PlayIcon size={18} />
          {t(
            pending && friends.outgoingChallengeTargetId === player.id
              ? 'social.challengeSent'
              : cooldown > 0
                ? 'social.cooldown'
                : referenceLayout ? 'reference.play' : 'social.challenge',
            { count: cooldown }
          )}
        </button>
      ) : incoming ? (
        <button
          className="duel-button duel-button--follow"
          disabled={busy}
          onClick={() => void run(async () => {
            await friends.acceptRequest(player.id);
            const result = useFriendsStore.getState();
            if (!result.error && result.friends.some(item => item.id === player.id)) onAccepted?.(player.id);
          })}
        >
          <CheckIcon size={18} />
          {t('social.accept')}
        </button>
      ) : outgoing ? (
        <button
          className="duel-button duel-button--secondary"
          disabled={busy}
          onClick={() => void run(() => friends.rejectRequest(player.id))}
        >
          {t('social.cancelRequest')}
        </button>
      ) : (
        <button
          className="duel-button duel-button--follow"
          disabled={busy || friends.isSendingFriendRequest}
          onClick={() => void run(() => friends.sendFriendRequest(player.id))}
        >
          {t(friends.sendingFriendRequestTo === player.id ? 'social.sending' : 'social.addFriend')}
        </button>
      )}
      {incoming && (
        <button
          className="duel-button duel-button--secondary"
          disabled={busy}
          onClick={() => void run(() => friends.rejectRequest(player.id))}
        >
          {t('social.decline')}
        </button>
      )}
      {!compact && (
        <button
          className="duel-button duel-button--secondary duel-button--more"
          aria-label={t('social.more')}
          onClick={() => {
            friends.clearError();
            setMenu('menu');
          }}
        >
          <MoreIcon size={24} />
          <span>{t('social.more')}</span>
        </button>
      )}
      {!friend && !compact && <p className="social-action-note">{t('social.chatAccess')}</p>}
      {friend && !friend.online && !compact && (
        <p className="social-action-note">{t('savedChallenges.offlineFriendHint')}</p>
      )}
      {menu && (
        <SocialDialog
          variant={menu === 'menu' ? undefined : 'confirmation'}
          title={t(menu === 'menu' ? 'social.playerActions' : 'social.' + menu + 'Title', {
            name: player.displayName,
          })}
          onClose={() => setMenu(null)}
          busy={busy}
          footer={
            menu !== 'menu' ? (
              <div className="social-confirm-actions">
                <button
                  className="duel-button duel-button--secondary"
                  disabled={busy}
                  onClick={() => setMenu(null)}
                >
                  {t('common.cancel')}
                </button>
                <button
                  className="duel-button duel-button--danger"
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      menu === 'block' ? friends.blockUser(player.id) : friends.removeFriend(player.id)
                    )
                  }
                >
                  {t(busy ? 'social.saving' : 'social.' + menu)}
                </button>
              </div>
            ) : undefined
          }
        >
          {menu === 'menu' ? (
            <div className="social-menu">
              {friend && <button onClick={() => setMenu('remove')}>{t('social.remove')}</button>}
              <button className="social-menu__danger" onClick={() => setMenu('block')}>{t('social.block')}</button>
              <button onClick={() => void useReportStore.getState().open({ kind: 'player', targetUserId: player.id, subject: player.displayName })}>{t('reports.reportPlayer')}</button>
            </div>
          ) : (
            <p className="social-muted">{t('social.' + menu + 'Hint')}</p>
          )}
          {friends.error && (
            <p className="duel-notice" data-feedback="notice" role="alert">
              {playerErrorText(t, friends.error, 'friends')}
            </p>
          )}
        </SocialDialog>
      )}
      {challenge && (
        <PlayerChallenge player={player} onClose={() => setChallenge(false)} onSent={id => {
          setChallenge(false);
          if (id) openSavedChallenge(id);
        }} />
      )}
    </div>
  );
}
