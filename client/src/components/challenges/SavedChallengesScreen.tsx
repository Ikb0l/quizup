import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSavedChallengeStore } from '../../stores/savedChallengeStore';
import { useCategoryStore } from '../../stores/categoryStore';
import { useGameStore } from '../../stores/gameStore';
import { isSavedChallengeTerminal, savedChallengeFilter, savedChallengeOpponent, savedChallengeStatusKey } from '../../lib/saved-challenges';
import type { SavedChallenge, SavedChallengeFilter, SavedChallengeReview } from '../../shared/types/savedChallenge';
import { DiscoveryHeader, DiscoveryState, TopicArtwork } from '../discovery/DiscoveryUI';
import { PlayerPortrait, SocialDialog } from '../social/SocialUI';
import { BookIcon, CheckIcon, ClockIcon, PlayIcon, RefreshIcon, TrophyIcon } from '../ui/Icons';
import { QuestionRenderer } from '../game/questions/QuestionRenderer';
import { QuestionImage } from '../game/QuestionImage';
import { preloadQuestionImage } from '../../shared/lib/questionImageCache';
import { useReportStore } from '../../stores/reportStore';
import '../../styles/saved-challenges.css';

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
  return <div className="saved-topic"><TopicArtwork topic={topic} /><span><strong>{challenge.topicName}</strong><small>{t('savedChallenges.questions', { count: challenge.questionCount })}</small></span></div>;
}
export function ChallengeError({ code, onRetry, busy = false }: { code: string; onRetry?: () => void; busy?: boolean }) {
  const { t } = useTranslation();
  return <div className="saved-notice" role="alert"><p>{t('savedChallenges.errors.' + code, { defaultValue: t('savedChallenges.errors.unavailable') })}</p>
    {onRetry && <button className="discovery-text-button" onClick={onRetry} disabled={busy}>{t('common.retry')}</button>}</div>;
}
export default function SavedChallengesScreen({ challengeId, onBack, onOpen, onFindFriends }: {
  challengeId: string | null; onBack: () => void; onOpen: (id: string) => void; onFindFriends: () => void;
}) {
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
  if (challengeId) return <SavedChallengeDetail id={challengeId} onBack={onBack} onOpen={onOpen} now={now} />;
  const rows = store.challenges.filter(challenge => savedChallengeFilter(challenge) === filter);
  return <main id="saved-challenges-screen" className="discovery reference-paper content-scrollable saved-page"><div className="discovery-wrap saved-wrap">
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
        return <button className="saved-row" key={challenge.id} onClick={() => onOpen(challenge.id)}>
          <PlayerPortrait name={opponent.displayName} src={opponent.avatarUrl} />
          <span className="saved-row__copy"><strong>{opponent.displayName}</strong><span>{challenge.topicName}</span><small>{t('savedChallenges.status.' + savedChallengeStatusKey(challenge))}{challenge.expiresAt && challenge.status === 'pending' && challenge.myAttempt.status === 'not_started' && ' · ' + t('savedChallenges.timeLeft', { time: t('savedChallenges.' + deadlineText(challenge.expiresAt, now).key, { count: deadlineText(challenge.expiresAt, now).count }) })}</small></span>
          <span className={'saved-row__action' + (incoming ? ' saved-row__action--active' : '')}>{incoming ? <PlayIcon size={19} /> : challenge.status === 'completed' ? <TrophyIcon size={19} /> : <ClockIcon size={19} />}<span>{t(incoming ? 'savedChallenges.openAttempt' : 'savedChallenges.view')}</span></span>
        </button>;
      })}
    </div> : !store.listError && <DiscoveryState title={t('savedChallenges.empty.' + filter)} description={t('savedChallenges.emptyHint.' + filter)} action={t('savedChallenges.findFriend')} onAction={onFindFriends} />}
    {store.nextCursor && <button className="discovery-button discovery-button--secondary saved-more" disabled={store.loading || store.loadingMore} onClick={() => void store.fetchList({ append: true })}>{t(store.loadingMore ? 'common.loading' : 'activity.loadMore')}</button>}
  </div></main>;
}

function SavedChallengeDetail({ id, onBack, onOpen, now }: { id: string; onBack: () => void; onOpen: (id: string) => void; now: number }) {
  const { t } = useTranslation();
  const store = useSavedChallengeStore();
  const challenge = store.details[id];
  const gamePhase = useGameStore(state => state.phase);
  const [confirmation, setConfirmation] = useState<'leave' | 'decline' | 'cancel' | null>(null);
  const [rematching, setRematching] = useState(false);
  const previousId = useRef(id);
  const boundary = useRef('');
  const active = challenge?.myAttempt.status === 'in_progress';
  const { busy, detailLoading, fetchDetail } = store;
  useEffect(() => {
    const back = () => { if (active) setConfirmation('leave'); else onBack(); };
    window.addEventListener('saved-challenge-back', back);
    return () => window.removeEventListener('saved-challenge-back', back);
  }, [active, onBack]);
  useEffect(() => { if (previousId.current !== id) { previousId.current = id; boundary.current = ''; } }, [id]);
  // Crossing a persisted boundary asks the server to resolve reading, media, or timeout.
  const attempt = challenge?.myAttempt;
  const due = attempt?.phase === 'reading' ? attempt.question?.answersOpenAtMs : attempt?.phase === 'answering' ? attempt.question?.answerDeadlineMs : attempt?.phase === 'media_ready' ? attempt.media?.deadlineMs : undefined;
  useEffect(() => {
    const key = id + ':' + attempt?.questionNumber + ':' + attempt?.phase + ':' + due;
    if (active && due && now >= due && boundary.current !== key && !busy && !detailLoading) {
      boundary.current = key; void fetchDetail(id, true);
    }
  }, [active, due, now, id, attempt?.questionNumber, attempt?.phase, busy, detailLoading, fetchDetail]);
  if (!challenge) return <main id="saved-challenge-detail" className="discovery reference-paper content-scrollable saved-page"><div className="discovery-wrap saved-wrap">
    <DiscoveryHeader title={t('savedChallenges.title')} onBack={onBack} />
    {store.error ? <ChallengeError code={store.error} onRetry={store.errorRetryable ? () => void store.fetchDetail(id) : undefined} /> : <DiscoveryState loading title={t('common.loading')} />}
  </div></main>;
  const opponent = savedChallengeOpponent(challenge);
  const me = challenge.myRole === 'creator' ? challenge.creator : challenge.recipient;
  const terminal = isSavedChallengeTerminal(challenge);
  const final = challenge.status === 'completed' && !!challenge.result;
  const finished = challenge.myAttempt.status === 'completed';
  const attempted = challenge.myAttempt.status !== 'not_started';
  const canStart = !terminal && challenge.myAttempt.status === 'not_started' && (challenge.myRole === 'creator' || challenge.status === 'pending');
  const showReview = !active && (finished || terminal) && (challenge.myAttempt.review?.length || 0) > 0;
  const back = () => { if (active) setConfirmation('leave'); else onBack(); };
  const rematch = async () => {
    if (rematching || store.busy) return;
    setRematching(true);
    const next = await store.createChallenge(opponent.id, challenge.categoryId);
    setRematching(false); if (next) onOpen(next.id);
  };
  return <main id="saved-challenge-detail" className={'discovery content-scrollable saved-page ' + (active ? 'saved-attempt arena' : 'reference-paper')}><div className="discovery-wrap saved-wrap">
    <DiscoveryHeader title={t(active ? 'savedChallenges.playAnytime' : 'savedChallenges.detailTitle')} onBack={back}>
      {!active && <button className="discovery-icon-button" disabled={!!store.busy || !!store.detailLoading} aria-label={t('activity.refresh')} onClick={() => void store.fetchDetail(id)}><RefreshIcon size={21} /></button>}
    </DiscoveryHeader>
    {active ? <SavedChallengeAttempt challenge={challenge} now={now} /> : <>
      <ChallengeTopic challenge={challenge} />
      <div className="saved-heading saved-heading--detail"><span className="saved-eyebrow">{t('savedChallenges.playAnytime')}</span><h1>{t(final ? challenge.result!.draw ? 'savedChallenges.draw' : challenge.result!.winnerId === me.id ? 'savedChallenges.youWon' : 'savedChallenges.friendWon' : terminal ? 'savedChallenges.status.' + challenge.status : finished ? 'savedChallenges.attemptFinished' : 'savedChallenges.status.' + savedChallengeStatusKey(challenge), { name: opponent.displayName })}</h1>
        <p>{terminal && !final && challenge.terminalReason ? t('savedChallenges.terminalReason.' + challenge.terminalReason, { defaultValue: t('savedChallenges.terminalHint.' + challenge.status) }) : t(final ? 'savedChallenges.finalHint' : terminal ? 'savedChallenges.terminalHint.' + challenge.status : finished ? 'savedChallenges.sentHint' : 'savedChallenges.inviteHint', { name: opponent.displayName })}</p>
      </div>
      <div className="saved-versus" data-final={final}>
        <div><PlayerPortrait name={me.displayName} src={me.avatarUrl} /><strong>{t('savedChallenges.you')}</strong><b>{attempted ? challenge.myAttempt.score : '—'}</b><span>{attempted ? t('savedChallenges.accuracy', { correct: challenge.myAttempt.correct, count: challenge.questionCount, percent: Math.round(challenge.myAttempt.correct / Math.max(1, challenge.questionCount) * 100) }) : t('savedChallenges.notStarted')}</span></div>
        <span className="saved-versus__middle">{final ? <TrophyIcon size={25} /> : <ClockIcon size={25} />}</span>
        <div><PlayerPortrait name={opponent.displayName} src={opponent.avatarUrl} /><strong>{opponent.displayName}</strong><b>{final ? challenge.opponentAttempt.score : <span className="saved-score-hidden"><ClockIcon size={24} /><span className="sr-only">{t('savedChallenges.scoreHidden')}</span></span>}</b><span>{final ? t('savedChallenges.accuracy', { correct: challenge.opponentAttempt.correct, count: challenge.questionCount, percent: Math.round((challenge.opponentAttempt.correct || 0) / Math.max(1, challenge.questionCount) * 100) }) : t('savedChallenges.opponentStatus.' + challenge.opponentAttempt.status)}</span></div>
      </div>
      {challenge.expiresAt && challenge.status === 'pending' && challenge.myAttempt.status === 'not_started' && <p className="saved-deadline" data-urgent={new Date(challenge.expiresAt).getTime() - now < 3_600_000}><ClockIcon size={18} />{t('savedChallenges.startWithin', { time: t('savedChallenges.' + deadlineText(challenge.expiresAt, now).key, { count: deadlineText(challenge.expiresAt, now).count }) })}</p>}
      {canStart && <>
        <ul className="saved-rules"><li><CheckIcon size={18} />{t('savedChallenges.rules.same', { count: challenge.questionCount })}</li><li><ClockIcon size={18} />{t('savedChallenges.rules.once')}</li><li><BookIcon size={18} />{t('savedChallenges.rules.scores')}</li><li><CheckIcon size={18} />{t('savedChallenges.rules.online')}</li></ul>
        <div className="saved-start-action"><button className="discovery-button saved-primary" disabled={!!store.busy || !['idle', 'selecting'].includes(gamePhase)} onClick={() => void store.act('start', id)}><PlayIcon size={20} />{t(store.busy === 'start' ? 'common.loading' : challenge.myRole === 'creator' ? 'savedChallenges.playFirst' : 'savedChallenges.start')}</button></div>
        {!['idle', 'selecting'].includes(gamePhase) && <p className="saved-muted">{t('savedChallenges.finishLiveFirst')}</p>}
      </>}
      {finished && !terminal && <p className="saved-muted saved-score-note">{t('savedChallenges.scoreHiddenHint')}</p>}
      <div className="saved-detail-actions">
        {challenge.myRole === 'recipient' && challenge.status === 'pending' && challenge.myAttempt.status === 'not_started' && <button className="discovery-text-button" disabled={!!store.busy} onClick={() => setConfirmation('decline')}>{t('savedChallenges.decline')}</button>}
        {challenge.myRole === 'creator' && !terminal && challenge.recipient && challenge.opponentAttempt.status === 'not_started' && <button className="discovery-text-button" disabled={!!store.busy} onClick={() => setConfirmation('cancel')}>{t('savedChallenges.cancel')}</button>}
        {terminal && <button className="discovery-button saved-primary" disabled={!!store.busy || rematching} onClick={() => void rematch()}><PlayIcon size={18} />{t(rematching ? 'common.loading' : 'savedChallenges.rematch')}</button>}
      </div>
      {showReview && <ChallengeReview challenge={challenge} />}
    </>}
    {store.error && <ChallengeError code={store.error} busy={!!store.busy} onRetry={store.errorRetryable ? () => {
      if (store.pendingAnswer?.challengeId === id) void store.retryAnswer();
      else if (challenge.myAttempt.phase === 'media_ready' && challenge.myAttempt.media) {
        const media = challenge.myAttempt.media;
        void preloadQuestionImage(media.image.id).then(() => store.act('media_ready', id, { questionNumber: media.questionNumber, mediaStatus: 'ready' }), () => store.act('media_ready', id, { questionNumber: media.questionNumber, mediaStatus: 'failed' }));
      } else void store.fetchDetail(id);
    } : undefined} />}
    {confirmation && <SocialDialog title={t('savedChallenges.confirm.' + confirmation + 'Title')} busy={!!store.busy} onClose={() => setConfirmation(null)} footer={<div className="social-confirm-actions">
      <button className="duel-button duel-button--secondary" disabled={!!store.busy} onClick={() => setConfirmation(null)}>{t(confirmation === 'leave' ? 'savedChallenges.keepPlaying' : 'common.cancel')}</button>
      <button className={'duel-button' + (confirmation === 'leave' ? '' : ' duel-button--danger')} disabled={!!store.busy} onClick={() => {
        if (confirmation === 'leave') { setConfirmation(null); onBack(); }
        else void store.act(confirmation, id).then(result => { if (result) setConfirmation(null); });
      }}>{t('savedChallenges.confirm.' + confirmation + 'Action')}</button>
    </div>}><p className="social-muted">{t('savedChallenges.confirm.' + confirmation + 'Hint')}</p>{store.error && <ChallengeError code={store.error} />}</SocialDialog>}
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

function SavedChallengeAttempt({ challenge, now }: { challenge: SavedChallenge; now: number }) {
  const { t } = useTranslation();
  const store = useSavedChallengeStore();
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  const attempt = challenge.myAttempt;
  const q = attempt.question;
  const reveal = attempt.reveal;
  const reading = attempt.phase === 'reading';
  const seconds = q ? Math.max(0, Math.ceil(((reading ? q.answersOpenAtMs : q.answerDeadlineMs) - now) / 1000)) : 0;
  const pending = store.pendingAnswer?.challengeId === challenge.id ? store.pendingAnswer : null;
  const locked = !online || !!store.busy || !!pending || !q?.answersAvailable || reading || seconds <= 0;
  const opponent = savedChallengeOpponent(challenge);
  return <section className="saved-game" aria-label={t('savedChallenges.attempt')}>
    <div className="saved-game__players"><span><PlayerPortrait name={challenge.myRole === 'creator' ? challenge.creator.displayName : challenge.recipient.displayName} src={challenge.myRole === 'creator' ? challenge.creator.avatarUrl : challenge.recipient.avatarUrl} /><strong>{t('savedChallenges.you')}</strong><b>{attempt.score}</b></span><span className="saved-game__friend"><PlayerPortrait name={opponent.displayName} src={opponent.avatarUrl} /><strong>{opponent.displayName}</strong><small>{t(challenge.opponentAttempt.status === 'completed' ? 'savedChallenges.opponentStatus.completed' : 'savedChallenges.playsLater')}</small></span></div>
    <div className="saved-game__progress"><span>{t('savedChallenges.questionOf', { number: Math.min(attempt.questionNumber, challenge.questionCount), count: challenge.questionCount })}</span><span title={challenge.topicName}>{challenge.topicName}</span></div>
    <progress className="saved-progress" value={attempt.answered} max={challenge.questionCount} aria-label={t('savedChallenges.progress')} />
    {!online && <ChallengeError code="offline" />}
    {attempt.phase === 'media_ready' ? <EssentialChallengeMedia challenge={challenge} /> : reveal ? <>
      <div className="saved-reveal" data-correct={reveal.correct}><span className="saved-reveal__icon">{reveal.correct ? <CheckIcon size={28} /> : <ClockIcon size={28} />}</span><h1>{t(reveal.correct ? 'savedChallenges.correct' : reveal.answerIndex === null || reveal.answerIndex < 0 ? 'savedChallenges.timeUp' : 'savedChallenges.incorrect')}</h1><strong>+{reveal.scoreGained}</strong></div>
      {q && <><h2 className="saved-question">{q.text}</h2><QuestionRenderer mode="reveal" question={q} revealPhase="scores" correctIndex={reveal.correctIndex} myAnswerIndex={reveal.answerIndex} compact visualStyle="modernClassic" animationDelayBase={0} animationDelayStep={0} /></>}
      {reveal.explanation && <p className="saved-explanation">{reveal.explanation}</p>}
      <button className="discovery-button saved-primary" disabled={!online || !!store.busy || now < reveal.nextAvailableAtMs} onClick={() => void store.act('next', challenge.id, { questionNumber: reveal.questionNumber })}>{t(store.busy === 'next' ? 'common.loading' : 'savedChallenges.nextQuestion')}</button>
    </> : q ? <>
      <div className="saved-timer" data-urgent={!reading && seconds <= 5} role="timer" aria-label={t(reading ? 'savedChallenges.readingSeconds' : 'savedChallenges.remainingSeconds', { count: seconds })}><ClockIcon size={20} /><strong>{seconds}s</strong><span>{t(reading ? 'savedChallenges.reading' : 'savedChallenges.answerTime')}</span></div>
      {q.passage && <div className="saved-passage"><p>{q.passage}</p></div>}
      {q.image && <QuestionImage image={q.image} />}
      <h1 className="saved-question">{q.text}</h1>
      <QuestionRenderer key={q.id} mode="answer" question={q} isLocked={locked} selectedAnswerIndex={pending?.questionNumber === q.questionNumber ? pending.answerIndex : null} answerSubmitted={!!pending} onSelectAnswer={index => void store.answer(challenge.id, q.questionNumber, index)} compact visualStyle="modernClassic" animationDelayBase={0} animationDelayStep={0} />
      {reading && <p className="saved-game__hint" role="status">{t('savedChallenges.answersSoon')}</p>}
      {pending && <p className="saved-game__hint" role="status">{t(store.busy ? 'savedChallenges.savingAnswer' : 'savedChallenges.answerUncertain')}</p>}
      {pending && !store.busy && <button className="discovery-button discovery-button--secondary saved-primary" disabled={!online} onClick={() => void store.retryAnswer()}>{t('savedChallenges.retryAnswer')}</button>}
    </> : <DiscoveryState loading title={t('savedChallenges.syncing')} />}
    <p className="saved-game__connection">{t('savedChallenges.timerPersists')}</p>
  </section>;
}

function ChallengeReview({ challenge }: { challenge: SavedChallenge }) {
  const { t } = useTranslation();
  const completed = challenge.status === 'completed';
  const opponent = savedChallengeOpponent(challenge);
  const answerText = (row: SavedChallengeReview, index: number | null | undefined) => typeof index === 'number' && index >= 0 ? row.options[index] || t('savedChallenges.noAnswer') : t('savedChallenges.noAnswer');
  return <section className="saved-review"><h2>{t('savedChallenges.review')}</h2><p className="saved-muted">{t(completed ? 'savedChallenges.reviewBothHint' : 'savedChallenges.reviewOwnHint')}</p>
    {(challenge.myAttempt.review || []).map(row => {
      const theirs = completed ? challenge.opponentAttempt.review?.find(other => other.questionNumber === row.questionNumber) : undefined;
      return <details className="saved-review__item" key={row.questionNumber}><summary><span className="saved-review__number">{row.questionNumber}</span><span>{row.text}</span><span className="saved-review__mark" data-correct={row.correct} aria-label={t(row.correct ? 'savedChallenges.correct' : 'savedChallenges.incorrect')}>{row.correct ? <CheckIcon size={18} /> : '—'}</span></summary>
        <div className="saved-review__body">{row.passage && <p className="saved-review__passage">{row.passage}</p>}{row.image && <QuestionImage image={row.image} />}
          <ul className="saved-review__options">{row.options.map((option, index) => <li key={index} data-correct={index === row.correctIndex}><span>{String.fromCharCode(65 + index)}</span><p>{option}</p>{index === row.correctIndex && <CheckIcon size={18} />}</li>)}</ul>
          <div className="saved-review__answers"><p><strong>{t('savedChallenges.you')}</strong><span>{answerText(row, row.answerIndex)}</span><small>{t('savedChallenges.answerPoints', { count: row.scoreGained })}</small></p>
            {theirs && <p><strong>{opponent.displayName}</strong><span>{answerText(row, theirs.answerIndex)}</span><small>{t('savedChallenges.answerPoints', { count: theirs.scoreGained })}</small></p>}</div>
          {row.explanation && <p className="saved-explanation">{row.explanation}</p>}
          <button className="discovery-text-button" onClick={() => void useReportStore.getState().open({ kind: 'question', matchId: 'saved-challenge:' + challenge.id, questionId: row.id, questionNumber: row.questionNumber, subject: row.text })}>{t('reports.reportQuestion')}</button>
        </div></details>;
    })}
  </section>;
}
