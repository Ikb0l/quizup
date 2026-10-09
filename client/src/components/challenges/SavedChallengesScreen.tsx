import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSavedChallengeStore } from '../../stores/savedChallengeStore';
import { useCategoryStore } from '../../stores/categoryStore';
import { isSavedChallengeTerminal, savedChallengeFilter, savedChallengeOpponent, savedChallengeStatusKey } from '../../lib/saved-challenges';
import type { SavedChallenge, SavedChallengeFilter } from '../../shared/types/savedChallenge';
import { DiscoveryHeader, DiscoveryState, TopicArtwork } from '../discovery/DiscoveryUI';
import { SocialDialog } from '../social/SocialUI';
import { ListPortrait } from '../social/ListPortrait';
import { BookIcon, ChallengeIcon, CheckIcon, ClockIcon, PlayIcon, RefreshIcon, ShieldIcon, TrophyIcon, UsersIcon } from '../ui/Icons';
import { SavedChallengeMatch } from './SavedChallengeMatch';
import { ReviewAnswersModal } from '../ui/ReviewAnswersModal';
import { savedMatchReview } from '../../lib/gameplay/savedMatchReview';
import { QuestionImage } from '../game/QuestionImage';
import { preloadQuestionImage } from '../../shared/lib/questionImageCache';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { ChallengePortrait, ChallengeVersus } from './ChallengePortrait';
import '../../styles/saved-challenges.css';
import '../../styles/saved-challenge-detail.css';

function useChallengeTime() {
  const offset = useSavedChallengeStore(state => state.clockOffsetMs);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 250);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  return now + offset;
}
function deadlineText(value: string | null, now: number) {
  const remaining = value ? Math.max(0, new Date(value).getTime() - now) : 0;
  return remaining >= 86_400_000 ? { key: 'days', count: Math.ceil(remaining / 86_400_000) }
    : remaining >= 3_600_000 ? { key: 'hours', count: Math.ceil(remaining / 3_600_000) }
      : { key: 'minutes', count: Math.ceil(remaining / 60_000) };
}
function ChallengeTopic({ challenge }: { challenge: SavedChallenge }) {
  const { t } = useTranslation();
  const categories = useCategoryStore(state => state.categories);
  const topic = categories.find(item => item.id === challenge.categoryId) || { id: challenge.categoryId, name: challenge.topicName, icon: '' };
  return <div className="saved-topic"><TopicArtwork topic={topic} priority="high" /><span><strong>{challenge.topicName}</strong><small>{t('savedChallenges.format', { count: challenge.questionCount })}</small></span></div>;
}

function ChallengeStage({ challenge, canStart }: { challenge: SavedChallenge; canStart: boolean }) {
  const { t } = useTranslation();
  const motion = useMotionEnabled();
  const me = challenge.myRole === 'creator' ? challenge.creator : challenge.recipient;
  const opponent = savedChallengeOpponent(challenge);
  const attempted = challenge.myAttempt.status !== 'not_started';
  const accuracy = (correct = 0) => t('savedChallenges.accuracy', {
    correct, count: challenge.questionCount,
    percent: Math.round(correct / Math.max(1, challenge.questionCount) * 100),
  });
  const players = [
    { player: me, mine: true, attempt: challenge.myAttempt },
    { player: opponent, mine: false, attempt: challenge.opponentAttempt },
  ];
  return <section className="saved-match-stage" data-motion={motion ? 'running' : 'reduced'} aria-label={t('savedChallenges.players')}>
    <div className="saved-versus" data-scores={attempted}>
      <svg className="saved-match-stage__trails" viewBox="0 0 600 220" fill="none" preserveAspectRatio="none" aria-hidden="true">
        <path d="M-50 184C110 184 80 30 215 30c82 0 110 143 230 143 80 0 114-62 205-62" />
        <path d="M-40 194C116 194 96 40 215 40c80 0 110 144 230 144 80 0 119-63 205-63" />
        <path d="M-30 34C130 34 92 186 215 186 330 186 308 35 445 35c88 0 114 56 200 56" />
      </svg>
      {players.map(({ player, mine, attempt }) => {
        const visibleScore = mine && attempted;
        const ready = mine && canStart;
        const completed = attempt.status === 'completed';
        return <div className="saved-player" key={player.id}>
          <ChallengePortrait name={player.displayName} src={player.avatarUrl} />
          <strong>{mine ? t('savedChallenges.you') : player.displayName}</strong>
          {attempted && <b>{visibleScore ? attempt.score : <span className="saved-score-hidden"><ShieldIcon size={22} /><small>{t('savedChallenges.scoreHidden')}</small></span>}</b>}
          <span className="saved-player__detail">
            {visibleScore ? <span className="saved-player__accuracy">{accuracy(attempt.correct)}</span> : <span className="saved-player__status" data-state={ready ? 'ready' : completed ? 'complete' : 'waiting'}>
              {ready ? <PlayIcon size={13} /> : completed ? <CheckIcon size={13} /> : <ClockIcon size={13} />}
              {t(ready ? 'savedChallenges.ready' : mine ? 'savedChallenges.notStarted' : 'savedChallenges.opponentStatus.' + attempt.status)}
            </span>}
          </span>
        </div>;
      })}
      <ChallengeVersus />
    </div>
    <ChallengeTopic challenge={challenge} />
    {!isSavedChallengeTerminal(challenge) && <p className="saved-comparison-note"><ShieldIcon size={16} /><span>{t('savedChallenges.scoreHiddenHint')}</span></p>}
  </section>;
}

function ChallengeError({ code, onRetry, busy = false }: { code: string; onRetry?: () => void; busy?: boolean }) {
  const { t } = useTranslation();
  return <div className="saved-notice" role="alert"><p>{t('savedChallenges.errors.' + code, { defaultValue: t('savedChallenges.errors.unavailable') })}</p>
    {onRetry && <button className="discovery-text-button" onClick={onRetry} disabled={busy}>{t('common.retry')}</button>}</div>;
}
export default function SavedChallengesScreen({ challengeId, onBack, onOpen, onFindFriends }: {
  challengeId: string | null; onBack: () => void; onOpen: (id?: string) => void; onFindFriends: () => void;
}) {
  const motion = useMotionEnabled();
  const store = useSavedChallengeStore();
  const { fetchDetail, fetchList } = store;
  const [filter, setFilter] = useState<SavedChallengeFilter>(() => {
    const saved = window.history.state?.challengeFilter;
    return ['your_turn', 'waiting', 'completed'].includes(saved) ? saved : 'your_turn';
  });
  const { t } = useTranslation();
  const now = useChallengeTime();
  useEffect(() => {
    if (challengeId) void fetchDetail(challengeId);
    else void fetchList();
    const refresh = () => {
      if (!document.hidden) {
        if (challengeId) void useSavedChallengeStore.getState().fetchDetail(challengeId, true);
        else void useSavedChallengeStore.getState().fetchList({ background: true });
      }
    };
    const timer = window.setInterval(refresh, challengeId ? 3000 : 30000);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(timer); window.removeEventListener('online', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [challengeId, fetchDetail, fetchList]);
  if (challengeId) return <SavedChallengeDetail key={challengeId} id={challengeId} onBack={onBack} onOpen={onOpen} now={now} />;
  const rows = store.challenges.filter(challenge => savedChallengeFilter(challenge) === filter);
  return <main id="saved-challenges-screen" data-motion={motion ? 'running' : 'reduced'} className="discovery reference-paper content-scrollable saved-page"><div className="discovery-wrap saved-wrap">
    <DiscoveryHeader title={t('savedChallenges.title')} onBack={onBack}><button className="discovery-icon-button" disabled={store.loading || store.loadingMore} aria-label={t('activity.refresh')} onClick={() => void store.fetchList()}><RefreshIcon size={21} /></button></DiscoveryHeader>
    <div className="saved-heading"><h1>{t('savedChallenges.title')}</h1><p>{t('savedChallenges.hubHint')}</p></div>
    <div className="saved-tabs" role="group" aria-label={t('savedChallenges.filter')}>
      {(['your_turn', 'waiting', 'completed'] as const).map(key => <button key={key} aria-pressed={filter === key} onClick={() => {
        setFilter(key); window.history.replaceState({ ...window.history.state, challengeFilter: key }, '');
      }}>{t('savedChallenges.tabs.' + key)}<span>{store.counts?.[key === 'your_turn' ? 'yourTurn' : key] ?? store.challenges.filter(row => savedChallengeFilter(row) === key).length}</span></button>)}
    </div>
    {store.listError && <ChallengeError code={store.listError} busy={store.loading} onRetry={() => void store.fetchList()} />}
    {store.loading && !store.loaded ? <DiscoveryState loading title={t('common.loading')} /> : rows.length ? <div className="saved-list" aria-busy={store.loading}>
      {rows.map(challenge => {
        const opponent = savedChallengeOpponent(challenge);
        const incoming = filter === 'your_turn';
        return <button className="saved-row" data-actionable={incoming} data-status={challenge.status} key={challenge.id} onClick={() => onOpen(challenge.id)}>
          <ListPortrait name={opponent.displayName} src={opponent.avatarUrl} active={incoming} />
          <span className="saved-row__copy"><strong>{opponent.displayName}</strong><span>{challenge.topicName}</span><small>{t('savedChallenges.status.' + savedChallengeStatusKey(challenge))}{challenge.expiresAt && challenge.status === 'pending' && challenge.myAttempt.status === 'not_started' && ' · ' + t('savedChallenges.timeLeft', { time: t('savedChallenges.' + deadlineText(challenge.expiresAt, now).key, { count: deadlineText(challenge.expiresAt, now).count }) })}</small></span>
          <span className={'saved-row__action' + (incoming ? ' saved-row__action--active' : '')}>{incoming ? <PlayIcon size={19} /> : challenge.status === 'completed' ? <TrophyIcon size={19} /> : <ClockIcon size={19} />}<span>{t(incoming ? 'savedChallenges.openAttempt' : 'savedChallenges.view')}</span></span>
        </button>;
      })}
    </div> : !store.listError && <DiscoveryState icon={<ChallengeIcon size={28} />} title={t('savedChallenges.empty.' + filter)} description={t('savedChallenges.emptyHint.' + filter)} action={t('savedChallenges.findFriend')} onAction={onFindFriends} />}
    {store.nextCursor && <button className="discovery-button discovery-button--secondary saved-more" disabled={store.loading || store.loadingMore} onClick={() => void store.fetchList({ append: true })}>{t(store.loadingMore ? 'common.loading' : 'activity.loadMore')}</button>}
  </div></main>;
}

function SavedChallengeDetail({ id, onBack, onOpen, now }: { id: string; onBack: () => void; onOpen: (id?: string) => void; now: number }) {
  const { t } = useTranslation();
  const motion = useMotionEnabled();
  const store = useSavedChallengeStore();
  const challenge = store.details[id];
  const [confirmation, setConfirmation] = useState<'leave' | 'decline' | 'cancel' | null>(null);
  const [rematching, setRematching] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const openHub = useCallback(() => onOpen(), [onOpen]);
  const boundary = useRef('');
  const active = challenge?.myAttempt.status === 'in_progress';
  const { busy, detailLoading, fetchDetail } = store;
  useEffect(() => {
    const back = () => { if (active) setConfirmation('leave'); else onBack(); };
    window.addEventListener('saved-challenge-back', back);
    return () => window.removeEventListener('saved-challenge-back', back);
  }, [active, onBack]);
  // Crossing a persisted boundary asks the server to resolve reading, media, or timeout.
  const attempt = challenge?.myAttempt;
  const due = attempt?.phase === 'reading' ? attempt.question?.answersOpenAtMs : attempt?.phase === 'answering' ? attempt.question?.answerDeadlineMs : attempt?.phase === 'media_ready' ? attempt.media?.deadlineMs : undefined;
  useEffect(() => {
    const key = id + ':' + attempt?.questionNumber + ':' + attempt?.phase + ':' + due;
    if (active && due && now >= due && boundary.current !== key && !busy && !detailLoading) {
      boundary.current = key; void fetchDetail(id, true);
    }
  }, [active, due, now, id, attempt?.questionNumber, attempt?.phase, busy, detailLoading, fetchDetail]);
  if (!challenge) return <main id="saved-challenge-detail" className="discovery reference-paper content-scrollable saved-page saved-detail"><div className="discovery-wrap saved-wrap">
    <DiscoveryHeader title={t('savedChallenges.title')} onBack={onBack} />
    {store.error ? <ChallengeError code={store.error} onRetry={store.errorRetryable ? () => void store.fetchDetail(id) : undefined} /> : <DiscoveryState loading title={t('common.loading')} />}
  </div></main>;
  const opponent = savedChallengeOpponent(challenge);
  const terminal = isSavedChallengeTerminal(challenge);
  const final = challenge.status === 'completed' && !!challenge.result;
  const finished = challenge.myAttempt.status === 'completed';
  const canStart = !terminal && challenge.myAttempt.status === 'not_started' && (challenge.myRole === 'creator' || challenge.status === 'pending');
  const showReview = terminal && (challenge.myAttempt.review?.length || 0) > 0;
  const back = () => { if (active) setConfirmation('leave'); else onBack(); };
  const rematch = async () => {
    if (rematching || store.busy) return;
    setRematching(true);
    const next = await store.createChallenge(opponent.id, challenge.categoryId);
    setRematching(false); if (next) onOpen(next.id);
  };
  const retry = async () => {
    if (store.pendingAnswer?.challengeId === id) return store.retryAnswer();
    if (challenge.myAttempt.phase === 'media_ready' && challenge.myAttempt.media) {
      const media = challenge.myAttempt.media;
      return preloadQuestionImage(media.image.id).then(() => store.act('media_ready', id, { questionNumber: media.questionNumber, mediaStatus: 'ready' }), () => store.act('media_ready', id, { questionNumber: media.questionNumber, mediaStatus: 'failed' }));
    }
    return store.fetchDetail(id);
  };
  const confirmationDialog = confirmation && <SocialDialog variant="confirmation" title={t('savedChallenges.confirm.' + confirmation + 'Title')} busy={!!store.busy} onClose={() => setConfirmation(null)} footer={<div className="social-confirm-actions">
      <button className="duel-button duel-button--secondary" disabled={!!store.busy} onClick={() => setConfirmation(null)}>{t(confirmation === 'leave' ? 'savedChallenges.keepPlaying' : confirmation === 'cancel' ? 'savedChallenges.keepChallenge' : 'common.cancel')}</button>
      <button className={'duel-button' + (confirmation === 'leave' ? '' : ' duel-button--danger')} disabled={!!store.busy} onClick={() => {
        if (confirmation === 'leave') { setConfirmation(null); onBack(); }
        else void store.act(confirmation, id).then(result => { if (result) setConfirmation(null); });
      }}>{t('savedChallenges.confirm.' + confirmation + 'Action')}</button>
    </div>}><p className="social-muted">{t('savedChallenges.confirm.' + confirmation + 'Hint')}</p>{store.error && <ChallengeError code={store.error} />}</SocialDialog>;
  if ((!terminal || final) && (playing || active || finished)) return <><SavedChallengeMatch challenge={challenge} now={now} onLeave={back} onOpenHub={openHub} onRetry={retry} onRematch={rematch} rematching={rematching}
    paused={!!confirmation} media={<EssentialChallengeMedia challenge={challenge} />}
    notice={store.error ? <ChallengeError code={store.error} /> : null} />{confirmationDialog}</>;
  return <main id="saved-challenge-detail" data-motion={motion ? 'running' : 'reduced'} className="discovery content-scrollable saved-page reference-paper saved-detail"><div className="discovery-wrap saved-wrap">
    <DiscoveryHeader title={t('savedChallenges.detailTitle')} onBack={back}>
      <button className="discovery-icon-button" disabled={!!store.busy || !!store.detailLoading} aria-label={t('activity.refresh')} onClick={() => void store.fetchDetail(id)}><RefreshIcon size={21} /></button>
    </DiscoveryHeader>
    <div className="saved-heading saved-heading--detail"><h1>{t('savedChallenges.status.' + savedChallengeStatusKey(challenge))}</h1>
      <p>{terminal ? t('savedChallenges.terminalReason.' + challenge.terminalReason, { defaultValue: t('savedChallenges.terminalHint.' + challenge.status) }) : t(challenge.myRole === 'creator' ? 'savedChallenges.firstHint' : 'savedChallenges.inviteHint', { name: opponent.displayName })}</p>
    </div>
    <ChallengeStage challenge={challenge} canStart={canStart} />
    {challenge.expiresAt && challenge.status === 'pending' && challenge.myAttempt.status === 'not_started' && <p className="saved-deadline" data-urgent={new Date(challenge.expiresAt).getTime() - now < 3_600_000}><ClockIcon size={18} />{t('savedChallenges.startWithin', { time: t('savedChallenges.' + deadlineText(challenge.expiresAt, now).key, { count: deadlineText(challenge.expiresAt, now).count }) })}</p>}
    {canStart && <>
      <p className="saved-attempt-note"><ClockIcon size={16} /><span>{t('savedChallenges.timerReminder')}</span></p>
      <details className="saved-how"><summary>{t('savedChallenges.howItWorks')}</summary>
        <ul className="saved-rules">
          <li><BookIcon size={16} /><span>{t('savedChallenges.rules.same', { count: challenge.questionCount })}</span></li>
          <li><UsersIcon size={16} /><span>{t('savedChallenges.rules.connection')}</span></li>
        </ul>
      </details>
      <div className="saved-start-action"><button className="discovery-button saved-primary" disabled={!!store.busy} onClick={() => setPlaying(true)}><PlayIcon size={20} />{t(store.busy === 'start' ? 'common.loading' : challenge.myRole === 'creator' ? 'savedChallenges.playFirst' : 'savedChallenges.start')}</button>
        {challenge.myRole === 'creator' && <button className="saved-decline" disabled={!!store.busy} onClick={() => setConfirmation('cancel')}>{t('savedChallenges.cancel')}</button>}
        {challenge.myRole === 'recipient' && challenge.status === 'pending' && <button className="saved-decline" disabled={!!store.busy} onClick={() => setConfirmation('decline')}>{t('savedChallenges.decline')}</button>}
      </div>
    </>}
    {terminal && <div className="saved-detail-actions"><button className="discovery-button saved-primary" disabled={!!store.busy || rematching} onClick={() => void rematch()}><PlayIcon size={18} />{t(rematching ? 'common.loading' : 'savedChallenges.rematch')}</button></div>}
    {showReview && <button className="discovery-button discovery-button--secondary saved-review-action" onClick={() => setReviewOpen(true)}>{t('results.reviewAnswers')}</button>}
    {store.error && <ChallengeError code={store.error} busy={!!store.busy} onRetry={store.errorRetryable ? () => void retry() : undefined} />}
    {confirmationDialog}
    <ReviewAnswersModal isOpen={reviewOpen} onClose={() => setReviewOpen(false)} questionHistory={savedMatchReview(challenge)} matchId={'saved-challenge:' + challenge.id} />
  </div></main>;
}

function EssentialChallengeMedia({ challenge }: { challenge: SavedChallenge }) {
  const media = challenge.myAttempt.media;
  const imageId = media?.image.id;
  const questionNumber = media?.questionNumber;
  const { t } = useTranslation();
  const act = useSavedChallengeStore(state => state.act);
  const error = useSavedChallengeStore(state => state.error);
  const busy = useSavedChallengeStore(state => state.busy);
  const [prepared, setPrepared] = useState<'ready' | 'failed' | null>(null);
  useEffect(() => {
    if (!imageId || !questionNumber) return;
    let cancelled = false;
    let readiness: 'ready' | 'failed' | null = null;
    const acknowledge = () => { if (!cancelled && readiness) void act('media_ready', challenge.id, { questionNumber, mediaStatus: readiness }); };
    void preloadQuestionImage(imageId).then(() => {
      readiness = 'ready'; if (!cancelled) { setPrepared('ready'); acknowledge(); }
    }, () => {
      readiness = 'failed'; if (!cancelled) { setPrepared('failed'); acknowledge(); }
    });
    window.addEventListener('online', acknowledge);
    return () => { cancelled = true; window.removeEventListener('online', acknowledge); };
  }, [challenge.id, imageId, questionNumber, act]);
  return <div className="saved-media"><DiscoveryState loading title={t('questionImage.loading')} description={t('savedChallenges.mediaHint')} />{media && <QuestionImage image={media.image} />}{error && prepared && media && <button className="discovery-button saved-primary" disabled={!!busy} onClick={() => void act('media_ready', challenge.id, { questionNumber: media.questionNumber, mediaStatus: prepared })}>{t('common.retry')}</button>}</div>;
}
