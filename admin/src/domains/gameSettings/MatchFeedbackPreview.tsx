import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FeedbackHeadline, ScoreFlight, MatchFeedbackSummary, StreakBadge, VictoryFire, type FeedbackText } from '../../../../client/src/components/game/MatchFeedbackView';
import { animateFeedbackAccents, animateFeedbackHeadline, celebrationTiming } from '../../../../client/src/lib/gameplay/feedbackAnimation';
import { selectFeedbackEvent } from '../../../../client/src/lib/gameplay/feedbackEvents';
import { nextStreakMilestone, streakTier } from '../../../../client/src/lib/gameplay/streakMilestones';
import type { QuestionData, MatchReviewItem, AnswerRevealData } from '../../../../client/src/shared/lib/nakama';
import en from '../../../../client/src/lib/i18n/locales/en.json';
import uz from '../../../../client/src/lib/i18n/locales/uz.json';
import leaderFireUrl from '../../../../client/public/art/effects/leader-fire.webp?url';
import correctAudio from '../../../../client/public/sounds/quizup/answer-correct.mp3?url';
import wrongAudio from '../../../../client/public/sounds/quizup/answer-wrong.mp3?url';
import streakAudio from '../../../../client/public/sounds/quizup/streak.mp3?url';
import depositAudio from '../../../../client/public/sounds/quizup/xp-gain.mp3?url';
import timeoutAudio from '../../../../client/public/sounds/quizup/timeout.mp3?url';
import { createRevealMotion } from '../../../../client/src/lib/gameplay/revealMotion';
import { animateScoreDeposit, animateScoreFlight, scoreFlightTiming } from '../../../../client/src/lib/gameplay/scoreDepositMotion';
import { SOUND_CATALOGUE } from '../../../../client/src/lib/audio/soundCatalogue';
import { closeFinishMargin, feedbackRevealWindow, type FeedbackProfile } from './matchFeedback';

type Scenario = 'streak' | 'correct' | 'wrong' | 'timeout' | 'lead' | 'best' | 'close';
export function MatchFeedbackPreview({ profile, revealMs, answerMs, questions, invalid }: {
  profile: FeedbackProfile; revealMs: number; answerMs: number; questions: number; invalid: boolean;
}) {
  const [scenario, setScenario] = useState<Scenario>('streak');
  const [streak, setStreak] = useState<number | null>(5);
  const [size, setSize] = useState('390');
  const [language, setLanguage] = useState<'en' | 'uz'>('en');
  const [reduced, setReduced] = useState(false);
  const [systemReduced, setSystemReduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [replay, setReplay] = useState(0);
  const [audioError, setAudioError] = useState('');
  const headline = useRef<HTMLDivElement>(null);
  const counter = useRef<HTMLElement>(null);
  const flight = useRef<HTMLDivElement>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const depositVoice = useRef<HTMLAudioElement | null>(null);
  const soundTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const soundGeneration = useRef(0);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setSystemReduced(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    const stop = () => { soundGeneration.current++; audio.current?.pause(); depositVoice.current?.pause(); soundTimers.current.forEach(clearTimeout); soundTimers.current = []; };
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hidden);
    return () => { stop(); document.removeEventListener('visibilitychange', hidden); };
  }, [scenario, streak, profile, reduced, systemReduced]);
  const motion = !invalid && !reduced && !systemReduced && profile.intensity !== 'off';
  const count = Math.max(1, Math.min(1000, Number.isFinite(questions) ? questions : 15));
  const currentStreak = scenario === 'streak' ? Math.min(streak ?? 1, count) : scenario === 'best' && count === 2 ? 2 : 1;
  const correct = scenario !== 'wrong' && scenario !== 'timeout';
  const streakBonus = currentStreak >= 5 ? 60 : currentStreak === 4 ? 40 : currentStreak === 3 ? 25 : currentStreak === 2 ? 10 : 0;
  const result = useMemo(() => ({ answerIndex: scenario === 'timeout' ? null : correct ? 0 : 1, correct,
    scoreGained: correct ? 150 + streakBonus : 0, timeMs: scenario === 'timeout' ? answerMs : 1200,
    scoreBreakdown: { base: correct ? 100 : 0, speed: correct ? 50 : 0, streak: correct ? streakBonus : 0, total: correct ? 150 + streakBonus : 0 },
    streak: correct ? currentStreak : 0, totalScore: 100 + (correct ? 150 + streakBonus : 0) }),
  [scenario, correct, streakBonus, answerMs, currentStreak]);
  // Give the previous correct answer time to clear the secondary headline cooldown.
  const number = Math.min(count, scenario === 'best' ? Math.max(3, profile.headlineCooldown + 2) : Math.max(2, currentStreak));
  const tier = streakTier(result.streak, count, profile.milestones);
  const event = useMemo(() => {
    const question: QuestionData = { questionNumber: number, totalQuestions: count, timeLimitMs: answerMs,
      question: { id: 'preview', text: '', options: ['A', 'B'], difficulty: 'medium' }, timeLimit: answerMs / 1000,
      questionStartTimeMs: 0, serverTimeMs: 0, scores: { me: 100, other: scenario === 'lead' ? 120 : 0 } };
    const reveal: AnswerRevealData = { questionNumber: number, correctIndex: 0, explanation: '',
      playerResults: { me: result, other: { correct: false, answerIndex: 1, scoreGained: 0, totalScore: scenario === 'lead' ? 120 : 0, streak: 0, timeMs: 2000 } } };
    const history: MatchReviewItem[] = Array.from({ length: number - 1 }, (_, i) => ({ questionNumber: i + 1,
      questionText: '', options: [], correctIndex: 0, explanation: '', myAnswerIndex: 0,
      myCorrect: scenario === 'streak' || (scenario === 'best' && i === 0), myTimeMs: Math.round(answerMs * .85),
      opponentAnswerIndex: null, opponentCorrect: false }));
    return selectFeedbackEvent(question, reveal, 'me', scenario === 'lead' ? 'other' : undefined, history, profile);
  }, [number, count, answerMs, scenario, result, profile]);
  const effectiveRevealMs = feedbackRevealWindow(revealMs, { ...profile, version: 1 }, [result], count);
  const landing = Math.min(960, effectiveRevealMs * .76);
  const chase = correct && profile.pointTrails && effectiveRevealMs >= 420;
  const timing = useMemo(() => celebrationTiming(effectiveRevealMs, profile, chase ? landing : 0),
    [effectiveRevealMs, profile, chase, landing]);
  const full = timing.full && motion && !!event;
  useLayoutEffect(() => {
    if (!replay || !full || !headline.current || document.hidden) return;
    const animation = animateFeedbackHeadline(headline.current, timing);
    const accents = animateFeedbackAccents(headline.current, timing);
    const cancel = () => { animation?.cancel(); accents.forEach(item => item.cancel()); };
    document.addEventListener('visibilitychange', cancel);
    return () => { cancel(); document.removeEventListener('visibilitychange', cancel); };
  }, [replay, full, timing, event]);
  useLayoutEffect(() => {
    if (!replay || !motion || !profile.pointTrails || !correct || scenario === 'close' || document.hidden || !counter.current || !flight.current || effectiveRevealMs < 420) return;
    const bounds = flight.current.getBoundingClientRect(), target = counter.current.getBoundingClientRect();
    const start = { x: bounds.width / 2, y: bounds.height * .7 };
    const punch = Math.min(340, effectiveRevealMs - landing);
    const timeline = createRevealMotion(landing + punch);
    const delta = { x: target.x + target.width / 2 - bounds.x - start.x, y: target.y + target.height / 2 - bounds.y - start.y };
    const deposits = animateScoreFlight(flight.current, start, delta, landing, timeline.play, {
      width: bounds.width || Number(size), above: start.y, below: bounds.height - start.y,
    });
    // A lead change must show the winning total as soon as the fire appears.
    const stopCount = scenario === 'lead' ? null : animateScoreDeposit(counter.current, 100, result.totalScore, deposits, Math.min(160, punch));
    timeline.play(counter.current, [{ transform: 'scale(1)' }, { transform: 'scale(1.35)', offset: .3 }, { transform: 'scale(1)' }], punch, landing);
    const stop = () => { timeline.cancel(); stopCount?.(); };
    document.addEventListener('visibilitychange', stop);
    return () => { stop(); document.removeEventListener('visibilitychange', stop); };
  }, [replay, size, landing, motion, profile.pointTrails, profile.scoreBreakdown, correct, scenario, effectiveRevealMs, result.totalScore]);
  const text: FeedbackText = (key, values) => {
    const copy = (language === 'uz' ? uz : en).matchFeedback as Record<string, string>;
    return (copy[key] || key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name as keyof NonNullable<typeof values>] ?? ''));
  };
  const audition = () => {
    const generation = ++soundGeneration.current;
    audio.current?.pause(); depositVoice.current?.pause(); soundTimers.current.forEach(clearTimeout); soundTimers.current = []; setAudioError('');
    if (invalid || !profile.sound || profile.soundGain <= 0 || document.hidden) return;
    const milestone = event?.kind === 'streak';
    const sound = scenario === 'timeout' ? 'timeout' : !correct ? 'answerWrong' : milestone ? 'streak' : 'answerCorrect';
    const source = sound === 'timeout' ? timeoutAudio : sound === 'answerWrong' ? wrongAudio : sound === 'streak' ? streakAudio : correctAudio;
    audio.current = new Audio(source);
    audio.current.volume = SOUND_CATALOGUE[sound].gain * profile.soundGain / 100;
    audio.current.playbackRate = milestone ? 1 + .06 * (Math.max(1, tier) - 1) : 1;
    // Schedule the complete cue together so an unresolved play promise cannot
    // revive cancelled score sounds after a draft change or unmount.
    void audio.current.play().catch(() => {
      if (generation === soundGeneration.current) setAudioError('Sound preview is unavailable in this browser.');
    });
    if (motion && correct && profile.pointTrails) {
      const packetCount = profile.scoreBreakdown ? Object.values(result.scoreBreakdown).slice(0, 3).filter(value => value > 0).length : 1;
      scoreFlightTiming(packetCount, landing).forEach((packet, index) => {
        soundTimers.current.push(setTimeout(() => {
          if (document.hidden || generation !== soundGeneration.current) return;
          depositVoice.current?.pause();
          const voice = new Audio(depositAudio); depositVoice.current = voice;
          voice.volume = SOUND_CATALOGUE.scoreDeposit.gain * profile.soundGain / 100;
          voice.playbackRate = 1 + index * .12;
          void voice.play().catch(() => {
            if (generation === soundGeneration.current) setAudioError('Score sound preview is unavailable in this browser.');
          });
        }, packet.landingMs));
      });
    }
  };
  const close = closeFinishMargin([1010, 1000], true, true, profile);
  return <section className="feedback-admin-preview" aria-labelledby="feedback-preview-title">
    <div className="feedback-admin-preview__title"><h3 id="feedback-preview-title">Match preview</h3></div>
    <div className="feedback-preview-controls" onChange={() => setReplay(0)}>
      <label>Moment<select value={scenario} onChange={event => setScenario(event.target.value as Scenario)}>
        <option value="streak">Streak milestone</option><option value="correct">Correct / fast answer</option><option value="wrong">Incorrect answer</option>
        <option value="timeout">Timeout</option><option value="lead">Take the lead</option><option value="best">Match personal best</option><option value="close">Close finish</option>
      </select></label>
      <label>Viewport<select value={size} onChange={event => setSize(event.target.value)}><option value="320">Phone · 320px</option><option value="390">Phone · 390px</option><option value="700">Desktop</option></select></label>
      <label>Language<select value={language} onChange={event => setLanguage(event.target.value as 'en' | 'uz')}><option value="en">English</option><option value="uz">Uzbek</option></select></label>
      {scenario === 'streak' && <label>Streak<input type="number" min={1} max={count} step={1} value={streak == null ? '' : currentStreak}
        onChange={event => setStreak(event.target.value === '' ? null : Math.max(1, Math.min(count, Math.trunc(event.target.valueAsNumber))))}
        onBlur={() => setStreak(currentStreak)} /></label>}
      <label className="feedback-preview-motion"><input type="checkbox" checked={reduced} onChange={event => setReduced(event.target.checked)} /> Reduced motion</label>
    </div>
    {invalid ? <div className="feedback-preview-viewport feedback-preview-paused" style={{ maxWidth: Number(size) }}>
      <p className="feedback-preview-question">Correct the highlighted fields to resume the preview.</p>
    </div> : <div className="feedback-preview-viewport" style={{ maxWidth: Number(size) }}>
      <div className="feedback-preview-portrait">
        <VictoryFire tier={scenario === 'close' ? 5 : 4} profile={profile} motion={motion} textureUrl={leaderFireUrl} /><span>AK</span>
        {scenario !== 'close' && profile.streakBadge && result.streak > 0 && <StreakBadge streak={result.streak} tier={tier} text={text} />}
      </div>
      {scenario !== 'close' && <strong key={result.totalScore} ref={counter} className="feedback-preview-score" aria-label={String(result.totalScore)}>{result.totalScore}</strong>}
      <div ref={flight} className="feedback-preview-flight" aria-hidden="true"><ScoreFlight points={result.scoreGained} breakdown={profile.scoreBreakdown ? result.scoreBreakdown : undefined} /></div>
      <div className="feedback-preview-scene">
        {scenario === 'close' ? <div className="feedback-preview-result"><strong>1010 : 1000</strong>{close != null && <p className="feedback-close-finish">{text('closeFinish', { count: close })}</p>}</div>
          : <>{full && event && <div ref={headline} className="feedback-headline-layer" data-still={replay === 0 || undefined}><FeedbackHeadline
            event={event} profile={profile} text={text} perfect={event.kind === 'streak' && event.count === count} /></div>}
            {!full && <span className="feedback-preview-question">{language === 'uz' ? 'Keyingi savolga tayyormisiz?' : 'Ready for the next question?'}</span>}</>}
      </div>
      {scenario !== 'close' && <MatchFeedbackSummary result={result} profile={profile} windowMs={answerMs} text={text}
        previous={!full} streak={result.streak} target={nextStreakMilestone(result.streak, count - number, count, profile.milestones)} event={event} />}
    </div>}
    {!invalid && scenario !== 'close' && <p className="feedback-preview-budget">Reveal window: <b>{effectiveRevealMs / 1000}s</b> · {full ? `Burst holds for ${(timing.holdMs / 1000).toFixed(1)}s.`
      : motion && correct && profile.pointTrails && effectiveRevealMs >= 420 ? 'Point flight only.' : 'Scores update immediately.'}</p>}
    <div className="feedback-preview-actions"><button type="button" onClick={() => setReplay(value => value + 1)} disabled={!motion || scenario === 'close' || (!full && (!profile.pointTrails || !correct || effectiveRevealMs < 420))}>Replay animation</button>
      <button type="button" onClick={audition} disabled={invalid || !profile.sound || profile.soundGain <= 0 || scenario === 'close'}>Listen to cue</button>
      {systemReduced && <span>System reduced motion is active.</span>}</div>
    {audioError && <p role="status">{audioError}</p>}
  </section>;
}
