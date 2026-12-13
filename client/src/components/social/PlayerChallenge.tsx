import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import type { Category } from '../../shared/types/game';
import { playerErrorText } from '../../lib/player-feedback';
import { useFriendsStore } from '../../stores/friendsStore';
import { useSavedChallengeStore } from '../../stores/savedChallengeStore';
import { useCategoryStore } from '../../stores/categoryStore';
import { ChallengeFriendDialog, type ChallengeFriendTarget } from '../ChallengeFriendDialog';

/** The same invitation and cooldown rules apply whether a friend or a topic was chosen first. */
export function PlayerChallenge({ player, topic, onClose, onSent }: {
  player: ChallengeFriendTarget;
  topic?: Category;
  onClose: () => void;
  onSent: (savedId?: string) => void;
}) {
  const { t } = useTranslation();
  const { online, pending, cooldown, challengeFriend } = useFriendsStore(useShallow(s => ({
    online: s.friends.find(friend => friend.id === player.id)?.online,
    pending: s.hasPendingOutgoingChallenge,
    cooldown: s.cooldownTargetId === player.id ? s.cooldownRemainingSeconds || 0 : 0,
    challengeFriend: s.challengeFriend,
  })));
  const { categories, isLoading, error, fetchCategories } = useCategoryStore();
  return <ChallengeFriendDialog
    target={player}
    categories={topic ? [topic] : categories}
    isLoadingCategories={isLoading}
    categoriesError={error}
    onRetryCategories={() => void fetchCategories({ force: true })}
    preferredTopicId={topic?.id ?? null}
    fixedTopic={!!topic}
    liveAvailable={!!online && !pending && cooldown <= 0}
    liveDisabledReason={t(!online ? 'savedChallenges.liveOffline' : pending ? 'savedChallenges.livePending' : 'social.cooldown',
      { count: cooldown })}
    onClose={onClose}
    onSubmit={async (categoryId, mode) => {
      if (mode === 'anytime') {
        const created = await useSavedChallengeStore.getState().createChallenge(player.id, categoryId);
        if (created) { onSent(created.id); return { ok: true }; }
        return { ok: false, message: t('savedChallenges.errors.' + (useSavedChallengeStore.getState().error || 'unavailable'),
          { defaultValue: t('savedChallenges.errors.unavailable') }) };
      }
      const result = await challengeFriend(player.id, categoryId);
      if (result.ok) { onSent(); return result; }
      if (result.cooldown) return result;
      return { ok: false, message: playerErrorText(t, result.message, 'challenge') };
    }}
  />;
}
