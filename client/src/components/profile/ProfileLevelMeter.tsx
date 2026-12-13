import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import type { LevelProgress } from '../../shared/types/progression';

export function ProfileLevelMeter({ progress, animate = true }: { progress: LevelProgress; animate?: boolean }) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const maximum = progress.nextLevelXp == null;
  const span = maximum ? 1 : Math.max(1, progress.nextLevelXp! - progress.levelStartXp);
  const value = maximum ? 1 : Math.max(0, Math.min(span, progress.xpIntoLevel));
  const fraction = value / span;
  const ref = useRef<SVGPathElement>(null);
  const spark = useRef<HTMLSpanElement>(null);
  const previous = useRef({ level: progress.level, fraction });
  const motion = useMotionEnabled() && animate;
  useEffect(() => {
    const line = ref.current;
    const last = previous.current;
    previous.current = { level: progress.level, fraction };
    if (!motion || !line?.animate || last.level > progress.level) return;
    const before = last.level === progress.level ? last.fraction : 0;
    if (fraction <= before) return;
    const timing = { duration: 850, easing: 'cubic-bezier(.2,.8,.2,1)' };
    const animation = line.animate([{ strokeDashoffset: 1 - before }, { strokeDashoffset: 1 - fraction }], timing);
    const glint = spark.current?.animate([
      { left: (2.5 + 95 * before) + '%', opacity: 0 },
      { opacity: 1, offset: .23 },
      { left: (2.5 + 95 * fraction) + '%', opacity: 1, offset: .84 },
      { opacity: 0, left: (2.5 + 95 * fraction) + '%' },
    ], timing);
    return () => { animation.cancel(); glint?.cancel(); };
  }, [fraction, progress.level, motion]);
  return <div className="profile-level">
    <svg className="profile-level__cap" viewBox="0 0 36 30" fill="none" aria-hidden="true"><path d="m2 9 16-7 16 7-16 7L2 9Z" fill="currentColor" /><path d="M8 14v8c7 6 13 6 20 0v-8l-10 5-10-5Z" fill="currentColor" /><path d="M3 11v12m-1 0h2v4H2z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
    <span className="profile-level__label" id={id}>{t('progression.level', { level: progress.level })}</span>
    <div className="profile-level__track" role="progressbar" aria-labelledby={id} aria-valuemin={0} aria-valuemax={span} aria-valuenow={value} aria-valuetext={t(maximum ? 'progression.maxXp' : 'progression.remaining', { xp: (maximum ? progress.xp : progress.xpRemaining).toLocaleString(i18n.language) })}>
      <svg viewBox="0 0 200 10" preserveAspectRatio="none" aria-hidden="true"><path d="M5 5H195" className="profile-level__base" /><path ref={ref} d="M5 5H195" pathLength="1" className="profile-level__fill" style={{ strokeDashoffset: 1 - fraction }} /></svg>
      <span aria-hidden="true" className="profile-level__spark" ref={spark} />
    </div>
    <span className="profile-level__percent">{maximum ? t('profileExperience.max') : Math.round(fraction * 100).toLocaleString(i18n.language) + '%'}</span>
  </div>;
}
