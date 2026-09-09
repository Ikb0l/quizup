import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import type { ChallengeFriendResult } from '../shared/types/challenge';
import { buildChallengeCategoryGroups } from '../lib/challengeCategories';
import { SocialDialog, PlayerPortrait, SocialEmpty } from './social/SocialUI';
import { TopicArtwork } from './discovery/DiscoveryUI';
import { ArrowLeftIcon, CheckIcon, PlayIcon, SearchIcon } from './ui/Icons';
export interface ChallengeFriendTarget {
  id: string;
  displayName: string;
  avatarUrl?: string;
}
interface ChallengeFriendDialogProps {
  target: ChallengeFriendTarget;
  categories: Category[];
  isLoadingCategories: boolean;
  preferredTopicId: string | null;
  onClose: () => void;
  onSubmit: (categoryId: string) => Promise<ChallengeFriendResult>;
}
export function ChallengeFriendDialog({
  target,
  categories,
  isLoadingCategories,
  preferredTopicId,
  onClose,
  onSubmit,
}: ChallengeFriendDialogProps) {
  const { t } = useTranslation();
  const groups = useMemo(() => buildChallengeCategoryGroups(categories), [categories]);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [topicId, setTopicId] = useState(preferredTopicId);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const group = groups.find((g) => g.id === groupId) || (groups.length === 1 ? groups[0] : null);
  const topics =
    group?.topics.filter((topic) => topic.name.toLowerCase().includes(query.toLowerCase())) || [];
  const selected = group?.topics.find((topic) => topic.id === topicId);
  const submit = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onSubmit(selected.id);
      if (!result.ok) {
        setError(result.message);
        setBusy(false);
      }
    } catch {
      setError(t('social.challengeError'));
      setBusy(false);
    }
  };
  return (
    <SocialDialog
      variant="challenge"
      title={t(group ? 'social.chooseTopic' : 'social.chooseCategory')}
      onClose={onClose}
      busy={busy}
      footer={
        group ? (
          <button
            className="duel-button duel-button--wide"
            disabled={!selected || busy || isLoadingCategories}
            onClick={() => void submit()}
          >
            <PlayIcon size={19} />
            {t(busy ? 'social.sending' : 'social.sendChallenge')}
          </button>
        ) : undefined
      }
    >
      <div className="social-challenge-target">
        <PlayerPortrait name={target.displayName} src={target.avatarUrl} />
        <span>
          <small>{t('social.challengePlayer')}</small>
          <strong>{target.displayName}</strong>
        </span>
      </div>
      {isLoadingCategories && !categories.length ? (
        <SocialEmpty title={t('social.loading')} />
      ) : group ? (
        <>
          {groups.length > 1 && (
            <button
              className="duel-text-button"
              onClick={() => {
                setGroupId(null);
                setQuery('');
                setTopicId(null);
                setError(null);
              }}
            >
              <ArrowLeftIcon size={17} />
              {t('social.allCategories')}
            </button>
          )}
          <label className="social-search">
            <SearchIcon size={18} />
            <span className="sr-only">{t('discovery.searchTopics')}</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('discovery.searchTopics')}
            />
          </label>
          <div className="social-challenge-topics">
            {topics.map((topic) => (
              <button
                key={topic.id}
                aria-pressed={topic.id === selected?.id}
                onClick={() => {
                  setTopicId(topic.id);
                  setError(null);
                }}
              >
                <TopicArtwork topic={topic} />
                <span>{topic.name}</span>
                {topic.id === selected?.id && <CheckIcon size={20} />}
              </button>
            ))}
          </div>
          {!topics.length && <SocialEmpty title={t('discovery.noResults')} />}
        </>
      ) : (
        <div className="social-challenge-groups">
          {groups.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setGroupId(item.id);
                setTopicId(item.topics.length === 1 ? item.topics[0].id : null);
              }}
            >
              <TopicArtwork topic={item.category} />
              <span>
                <strong>{item.category.name}</strong>
                <small>{t('discovery.topicCount', { count: item.topics.length })}</small>
              </span>
            </button>
          ))}
          {!groups.length && <SocialEmpty title={t('social.noChallengeTopics')} />}
        </div>
      )}
      {error && (
        <p className="duel-notice" role="alert">
          {error}
        </p>
      )}
    </SocialDialog>
  );
}
