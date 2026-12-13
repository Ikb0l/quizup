import { searchTopics } from '../lib/topicSearch';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import type { ChallengeFriendResult } from '../shared/types/challenge';
import { buildChallengeCategoryGroups } from '../lib/challengeCategories';
import { SocialDialog, PlayerPortrait, SocialEmpty } from './social/SocialUI';
import { TopicArtwork, TopicName } from './discovery/DiscoveryUI';
import { ArrowLeftIcon, CheckIcon, ClockIcon, PlayIcon, SearchIcon, UsersIcon } from './ui/Icons';
import '../styles/saved-challenges.css';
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
  fixedTopic?: boolean;
  onClose: () => void;
  onSubmit: (categoryId: string, mode: 'anytime' | 'live') => Promise<ChallengeFriendResult>;
  liveAvailable?: boolean;
  liveDisabledReason?: string;
  categoriesError?: string | null;
  onRetryCategories?: () => void;
}
export function ChallengeFriendDialog({
  target,
  categories,
  isLoadingCategories,
  preferredTopicId,
  fixedTopic,
  onClose,
  onSubmit,
  liveAvailable = true,
  liveDisabledReason,
  categoriesError,
  onRetryCategories,
}: ChallengeFriendDialogProps) {
  const { t } = useTranslation();
  const groups = useMemo(() => buildChallengeCategoryGroups(categories), [categories]);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [topicId, setTopicId] = useState(preferredTopicId);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'anytime' | 'live'>('anytime');
  const group = groups.find((g) => g.id === groupId) || (groups.length === 1 ? groups[0] : null);
  const topics = searchTopics(group?.topics || [], query);
  const selected = topics.find((topic) => topic.id === topicId);
  const submit = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onSubmit(selected.id, mode);
      if (!result.ok) {
        // A cooldown already has a localized, ticking label in the mode picker.
        setError(result.cooldown ? null : result.message);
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
      title={t('savedChallenges.inviteTitle')}
      onClose={onClose}
      busy={busy}
      footer={
        group ? (
          <button
            className="duel-button duel-button--wide"
            disabled={!selected || busy || (mode === 'live' && !liveAvailable)}
            onClick={() => void submit()}
          >
            <PlayIcon size={19} />
            {t(busy ? 'social.sending' : mode === 'live' ? 'social.sendChallenge' : 'savedChallenges.create')}
          </button>
        ) : undefined
      }
    >
      <div className="social-challenge-target">
        <PlayerPortrait name={target.displayName} src={target.avatarUrl} />
        <span>
          <strong>{target.displayName}</strong>
          {selected && <small className="challenge-topic-label" aria-live="polite">{selected.name}</small>}
        </span>
      </div>
      <div className="saved-mode-picker" role="group" aria-label={t('savedChallenges.chooseMode')}>
        <button aria-pressed={mode === 'anytime'} disabled={busy} onClick={() => { setMode('anytime'); setError(null); }}>
          <span className="saved-mode-picker__top"><ClockIcon size={27} /><span className="saved-mode-picker__check" aria-hidden="true">{mode === 'anytime' && <CheckIcon size={13} />}</span></span>
          <strong>{t('savedChallenges.playAnytime')}</strong><small>{t('savedChallenges.anytimeModeHint')}</small>
        </button>
        <button aria-pressed={mode === 'live'} disabled={busy || !liveAvailable} onClick={() => { setMode('live'); setError(null); }}>
          <span className="saved-mode-picker__top"><UsersIcon size={27} /><span className="saved-mode-picker__check" aria-hidden="true">{mode === 'live' && <CheckIcon size={13} />}</span></span>
          <strong>{t('savedChallenges.playLive')}</strong>
          <small>{liveAvailable ? t('savedChallenges.liveModeHint') : liveDisabledReason || t('savedChallenges.liveOffline')}</small>
        </button>
      </div>
      <p className="saved-mode-hint"><ClockIcon size={16} />{t(mode === 'anytime' ? 'savedChallenges.createHint' : 'savedChallenges.liveModeHint')}</p>
      {fixedTopic && selected ? null : isLoadingCategories && !categories.length ? (
        <SocialEmpty title={t('social.loading')} />
      ) : categoriesError && !categories.length ? (
        <SocialEmpty title={t('savedChallenges.errors.categories')} action={t('common.retry')} onAction={onRetryCategories} />
      ) : group ? (
        <>
          {groups.length > 1 && (
            <button
              className="duel-text-button"
              disabled={busy}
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
              disabled={busy}
              value={query}
              onChange={(e) => {
                const next = e.target.value;
                setQuery(next);
                if (selected && !searchTopics(group.topics, next).includes(selected)) {
                  setTopicId(null);
                  setError(null);
                }
              }}
              placeholder={t('discovery.searchTopics')}
            />
          </label>
          <div className="social-challenge-topics">
            {topics.map((topic) => (
              <button
                key={topic.id}
                disabled={busy}
                aria-pressed={topic.id === selected?.id}
                onClick={() => {
                  setTopicId(topic.id);
                  setError(null);
                }}
              >
                <TopicArtwork topic={topic} />
                <span><TopicName name={topic.name} highlight={query} /></span>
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
              disabled={busy}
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
        <p className="duel-notice" data-feedback="notice" role="alert">
          {error}
        </p>
      )}
    </SocialDialog>
  );
}
