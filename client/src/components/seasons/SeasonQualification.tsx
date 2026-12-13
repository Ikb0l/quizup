import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { seasonNumber } from '../../lib/seasons/presentation';

function Requirement({ label, current, required }: { label: string; current: number; required: number }) {
  const { t, i18n } = useTranslation();
  const fill = useRef<HTMLProgressElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const motion = useMotionEnabled();
  const fraction = required > 0 ? Math.min(1, current / required) : 1;
  const last = useRef(fraction);
  useEffect(() => {
    const from = last.current;
    last.current = fraction;
    const bar = fill.current;
    if (!bar?.animate || !motion || fraction <= from) return;
    // The native progress element retains the true value throughout the reveal.
    const timing = { duration: 560, easing: 'cubic-bezier(.2,.76,.22,1)' };
    const reveal = (value: number) => ({ clipPath: 'inset(0 ' + (100 - value * 100) + '% 0 0 round 4px)' });
    const grow = bar.animate([reveal(from), reveal(fraction)], timing);
    const spark = tip.current?.animate([
      { left: from * 100 + '%', opacity: 0 }, { opacity: 1, offset: .35 },
      { left: fraction * 100 + '%', opacity: 0 },
    ], timing);
    return () => { grow.cancel(); spark?.cancel(); };
  }, [motion, fraction]);
  return <div>
    <div><span>{label}</span><strong>{t('season.progress', {
      value: seasonNumber(current, i18n.language), total: seasonNumber(required, i18n.language),
    })}</strong></div>
    <span className="season-requirement">
      <progress ref={fill} value={required > 0 ? Math.min(current, required) : 1} max={required || 1} aria-label={label} />
      <span className="season-requirement__spark" ref={tip} aria-hidden="true" />
    </span>
  </div>;
}

export function SeasonQualification({ games, opponents, requiredGames, requiredOpponents, qualified, eligible }: {
  games: number; opponents: number; requiredGames: number; requiredOpponents: number; qualified: boolean; eligible: boolean;
}) {
  const { t } = useTranslation();
  const gamesLeft = requiredGames - games;
  const opponentsLeft = requiredOpponents - opponents;
  const remaining = [
    gamesLeft > 0 && t('season.gamesLeft', { count: gamesLeft }),
    opponentsLeft > 0 && t('season.opponentsLeft', { count: opponentsLeft }),
  ].filter(Boolean).join(' · ');
  return <div className="season-qualification">
    <Requirement label={t('season.games')} current={games} required={requiredGames} />
    <Requirement label={t('season.opponents')} current={opponents} required={requiredOpponents} />
    {eligible && <p className="season-qualification__hint" role="status">
      {qualified ? t('season.qualified') : remaining
        ? <><span>{t('season.standingsProgress')}</span>{' · '}{remaining}</>
        : t('season.placeUpdating')}
    </p>}
  </div>;
}
