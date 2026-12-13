import { playerErrorText } from '../lib/player-feedback';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFriendsStore } from '../stores/friendsStore';
import { useSavedChallengeStore } from '../stores/savedChallengeStore';
import { useDeadlinePassed } from '../hooks/useDeadlinePassed';
import { useCategoryStore } from '../stores/categoryStore';
import { gameSounds } from '../lib/audio';
import { PlayerPortrait, SocialDialog } from './social/SocialUI';
import { TopicArtwork } from './discovery/DiscoveryUI';
import type { ChallengeNotification } from '../shared/lib/nakama';

export function ChallengeModal({ onAccept }: { onAccept: (matchId: string) => Promise<void> }) {
  const challenge = useFriendsStore((s) => s.pendingChallenge);
  const savedRound = useSavedChallengeStore(s => s.playingId);
  const expired = useDeadlinePassed(challenge?.expiresAt ?? null);
  return challenge && !savedRound && !expired ? (
    <IncomingChallenge key={challenge.challengeId} challenge={challenge} onAccept={onAccept} />
  ) : null;
}
function IncomingChallenge({
  challenge,
  onAccept,
}: {
  challenge: ChallengeNotification;
  onAccept: (matchId: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const { acceptChallenge, declineChallenge, clearError } = useFriendsStore();
  const { categories, fetchCategories } = useCategoryStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const [startedAt] = useState(Date.now);
  const seconds = Math.max(0, Math.ceil((challenge.expiresAt - now) / 1000));
  const total = Math.max(1, Math.ceil((challenge.expiresAt - startedAt) / 1000));
  useEffect(() => {
    gameSounds.onChallenge(challenge.challengeId);
    clearError();
    void fetchCategories();
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [challenge.challengeId, clearError, fetchCategories]);
  const category = categories.find((c) => c.id === challenge.category);
  const decline = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await declineChallenge();
    } finally {
      setBusy(false);
    }
  };
  const accept = async () => {
    if (busy || seconds <= 0) return;
    setBusy(true);
    setError(null);
    clearError();
    try {
      const matchId = await acceptChallenge();
      if (matchId) await onAccept(matchId);
      else setError(playerErrorText(t, useFriendsStore.getState().error, 'challenge'));
    } catch {
      setError(t('social.challengeError'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SocialDialog
      variant="challenge"
      title={t('challenge.incoming')}
      onClose={() => void decline()}
      busy={busy}
      footer={
        <div className="social-confirm-actions">
          <button
            className="duel-button duel-button--secondary"
            disabled={busy}
            onClick={() => void decline()}
          >
            {t('challenge.decline')}
          </button>
          <button className="duel-button duel-button--accept" disabled={busy || seconds <= 0} onClick={() => void accept()}>
            {t(busy ? 'social.loading' : 'challenge.accept')}
          </button>
        </div>
      }
    >
      <div className="social-incoming">
        <PlayerPortrait name={challenge.fromDisplayName} src={challenge.fromAvatarUrl} />
        <h3>{challenge.fromDisplayName}</h3>
        <p>{t('social.incomingHint')}</p>
      </div>
      {category && (
        <div className="duel-topic-summary">
          <TopicArtwork topic={category} />
          <div>
            <strong>{category.name}</strong>
            <span>{t('social.friendChallenge')}</span>
          </div>
        </div>
      )}
      <div className="duel-recovery-time">
        <span>{t('challenge.time_left')}</span>
        <strong role="timer">{seconds}s</strong>
        <progress max={total} value={seconds} aria-label={t('challenge.time_left')} />
      </div>
      {error && (
        <p className="duel-notice" data-feedback="notice" role="alert">
          {error}
        </p>
      )}
    </SocialDialog>
  );
}
export default ChallengeModal;
