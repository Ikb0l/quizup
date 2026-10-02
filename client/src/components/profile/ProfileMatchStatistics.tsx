import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import type { DetailedProfile } from '../../stores/profileStore';

export function ProfileMatchStatistics({ stats }: { stats: DetailedProfile['globalStats'] }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const wins = Math.max(0, stats.wins), losses = Math.max(0, stats.losses), draws = Math.max(0, stats.draws);
  const total = wins + losses + draws;
  const outcomes = [
    { kind: 'wins', count: wins, start: 0, label: t('discovery.wins') },
    ...(draws ? [{ kind: 'draws', count: draws, start: wins, label: t('profileExperience.draws') }] : []),
    { kind: 'losses', count: losses, start: wins + draws, label: t('profileExperience.losses') },
  ];
  const motion = useMotionEnabled();
  const ref = useRef<SVGGElement>(null);
  const played = useRef<string | null>(null);
  const resultKey = [wins, losses, draws].join(':');
  useEffect(() => {
    const fill = ref.current;
    if (!motion) { played.current = resultKey; return; }
    if (!fill || played.current === resultKey) return;
    let animation: Animation | undefined;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      played.current = resultKey;
      animation = fill.animate([{ transform: 'scaleX(.03)', opacity: .5 }, { transform: 'scaleX(1)', opacity: 1 }], { duration: 800, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }, { threshold: .3 });
    observer.observe(fill);
    return () => { observer.disconnect(); animation?.cancel(); };
  }, [motion, resultKey]);
  return <section className="profile-match-stats" aria-labelledby={id}>
    <h2 id={id}>{t('profileExperience.statistics')}</h2>
    {total ? <>
      <div className="profile-match-stats__labels">{outcomes.map(outcome => <span key={outcome.kind} data-outcome={outcome.kind}>{outcome.label}</span>)}</div>
      <svg className="profile-match-stats__chart" viewBox="0 0 600 18" preserveAspectRatio="none" aria-hidden="true">
        <defs><clipPath id={id + '-shape'}><rect width="600" height="18" rx="9" /></clipPath></defs>
        <rect width="600" height="18" rx="9" className="profile-match-stats__track" />
        <g clipPath={'url(#' + id + '-shape)'}><g ref={ref} className="profile-match-stats__fill">{outcomes.filter(outcome => outcome.count > 0).map(outcome => <rect key={outcome.kind} data-outcome={outcome.kind} x={outcome.start / total * 600} width={outcome.count / total * 600} height="18" />)}
          {outcomes.filter(outcome => outcome.count > 0 && outcome.start > 0).map(outcome => <path key={outcome.kind} d={`M${outcome.start / total * 600} 0v18`} stroke="white" strokeWidth="4" vectorEffect="non-scaling-stroke" />)}
        </g></g>
      </svg>
      <dl className="profile-match-stats__values">{outcomes.map(outcome => <div key={outcome.kind} data-outcome={outcome.kind}><dt className="sr-only">{outcome.label}</dt><dd>{Math.round(outcome.count / total * 100).toLocaleString(i18n.language)}%<small>{t('profileExperience.matchCount', { count: outcome.count })}</small></dd></div>)}</dl>
    </> : <p className="profile-match-stats__empty">{t('profileExperience.noMatches')}</p>}
  </section>;
}
