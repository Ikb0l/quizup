import { ProgressionHistoryLabel } from '../progression/ProgressionSurfaces';
import { useProgressionStore } from '../../stores/progressionStore';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useCategoryStore } from '../../stores/categoryStore';
import { useMatchHistoryStore, type MatchMode, type MatchOutcome } from '../../stores/matchHistoryStore';
import { HistoryReviewModal } from './HistoryReviewModal';
import { SocialEmpty } from './SocialUI';

const modes: MatchMode[] = ['ranked', 'practice', 'challenge', 'tournament', 'bot'];
const outcomes: MatchOutcome[] = ['win', 'loss', 'draw', 'completed', 'cancelled'];

export function MatchHistoryPanel({ userId, matchId, onOpenPlayer }: { userId: string; matchId?: string; onOpenPlayer: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const state = useMatchHistoryStore();
  const progressionEnabled = useProgressionStore(state => state.snapshot?.enabled);
  const loadProgression = useProgressionStore(state => state.loadCollection);
  useEffect(() => { if (progressionEnabled) void loadProgression('history'); }, [progressionEnabled, loadProgression]);
  const { setOwner, fetchMatches, openReviewById } = state;
  const categories = useCategoryStore((s) => s.categories);
  useEffect(() => {
    setOwner(userId);
    void fetchMatches();
    return () => setOwner(null);
  }, [userId, setOwner, fetchMatches]);
  useEffect(() => { if (matchId) void openReviewById(matchId); }, [userId, matchId, openReviewById]);
  if (state.ownerId !== userId) return null;
  const topicName = (key: string) => categories.find((category) => category.id === key)?.name || key.replace(/_/g, ' ');
  const date = (timestamp: number) => timestamp > 0
    ? new Date(timestamp).toLocaleDateString(i18n.language, { month: i18n.language.startsWith('uz') ? '2-digit' : 'short', day: 'numeric', year: 'numeric' }) : '—';
  return <section className="social-section history-panel" aria-label={t('social.profileTab.history')}>
    <div className="history-filters">
      <label>{t('history.mode')}<select value={state.filters.mode} onChange={(event) => void state.setFilters({ mode: event.target.value as MatchMode | '' })}>
        <option value="">{t('history.allModes')}</option>
        {modes.map((mode) => <option key={mode} value={mode}>{t('history.modes.' + mode)}</option>)}
      </select></label>
      <label>{t('history.result')}<select value={state.filters.result} onChange={(event) => void state.setFilters({ result: event.target.value as MatchOutcome | '' })}>
        <option value="">{t('history.allResults')}</option>
        {outcomes.map((result) => <option key={result} value={result}>{t('history.outcomes.' + result)}</option>)}
      </select></label>
      <label className="history-filters__topic">{t('history.topic')}<select value={state.filters.category} onChange={(event) => void state.setFilters({ category: event.target.value })}>
        <option value="">{t('history.allTopics')}</option>
        {state.categories.map((key) => <option key={key} value={key}>{topicName(key)}</option>)}
      </select></label>
    </div>
    <p className="history-count" role="status">{t(state.loading ? 'social.loading' : 'history.matchCount', { count: state.total })}</p>
    {!!state.matches.length && <ol className="history-list">
      {state.matches.map((match) => <li key={match.matchId}>
        <button className={'history-match history-match--' + match.result} onClick={() => void state.openReview(match)}>
          <span className="history-match__outcome">{t('history.outcomes.' + match.result)}</span>
          <span className="history-match__identity">
            <strong>{match.mode === 'practice' ? topicName(match.category) : match.opponentName || t('match.opponent')}</strong>
            <small>{t('history.modes.' + match.mode)}{match.mode !== 'practice' && ' · ' + topicName(match.category)}</small>
            <small>{date(match.timestamp)}</small>
          </span>
          <span className="history-match__score">
            <strong>{match.mode === 'practice' ? match.playerScore : match.playerScore + ' : ' + match.opponentScore}</strong>
            {match.mode === 'ranked' && <small>{match.ratingPending ? t('progression.ratingPending') : (match.mmrChange >= 0 ? '+' : '') + match.mmrChange + ' MMR'}</small>}
            <ProgressionHistoryLabel matchId={match.matchId} timestamp={match.timestamp} />
            <small className="history-match__link">{t(match.reviewAvailable ? 'history.review' : 'history.summary')} <span aria-hidden="true">↗</span></small>
          </span>
        </button>
      </li>)}
    </ol>}
    {!state.loading && !state.error && !state.matches.length && <SocialEmpty title={t('social.noMatches')}
      description={t(state.filters.mode || state.filters.result || state.filters.category ? 'history.noFilteredMatches' : 'history.noMatchesHint')} />}
    {state.error && <div className="duel-notice" data-feedback="notice" role="alert">{t('history.loadError')}
      <button className="duel-text-button" onClick={() => void state.retry()}>{t('common.retry')}</button>
    </div>}
    {state.nextCursor && !state.error && <button className="duel-text-button history-more" disabled={state.loadingMore} onClick={() => void state.fetchMatches(true)}>
      {t(state.loadingMore ? 'social.loading' : 'social.loadMore')}
    </button>}
    {(state.selected || state.openingMatchId) && <HistoryReviewModal topicName={state.selected ? topicName(state.selected.category) : ''} onOpenPlayer={onOpenPlayer} />}
  </section>;
}
