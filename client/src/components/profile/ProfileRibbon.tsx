import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import type { AchievementItem } from '../../shared/types/progression';
import { achievementLabel } from '../progression/presentation';
import '../../styles/profile-ribbon.css';

function RibbonBand({ lower = false }: { lower?: boolean }) {
  const id = useId();
  const shape = lower ? 'M0 1H500l-13 29 13 29H10Z' : 'M0 1H490l10 58H0l13-29Z';
  return <svg className="profile-ribbon__art" viewBox="0 0 500 60" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id={id + '-foil'}><stop stopColor="var(--ribbon-edge)" /><stop offset=".36" stopColor="var(--ribbon-light)" /><stop offset=".74" stopColor="var(--ribbon-face)" /><stop offset="1" stopColor="var(--ribbon-light)" /></linearGradient>
      <linearGradient id={id + '-satin'}>
      <stop stopColor="white" stopOpacity="0"/><stop offset=".6" stopColor="white"/>
      <stop offset=".66" stopColor="white" stopOpacity=".3"/><stop offset="1" stopColor="white" stopOpacity="0"/>
    </linearGradient>
    <clipPath id={id + '-clip'}><path d={shape} /></clipPath>
    </defs>
    <path d={shape} fill={'url(#' + id + '-foil)'} />
    <path d={lower ? 'M2 2h495' : 'M2 2h486'} stroke="white" strokeOpacity=".45" vectorEffect="non-scaling-stroke" />
    <g clipPath={'url(#' + id + '-clip)'}><path className="profile-ribbon__shine" d="M-103-10h72L10 70h-72Z" fill={'url(#' + id + '-satin)'} /></g>
  </svg>;
}

/** Real award copy stays in HTML so it wraps and remains accessible over the SVG. */
export function ProfileRibbon({ item, onOpen, motionKey, className = '', animate = true }: {
  item: AchievementItem; onOpen: () => void; motionKey: string; className?: string; animate?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLButtonElement>(null);
  const played = useRef<string | null>(null);
  const motion = useMotionEnabled() && animate;
  useEffect(() => {
    const button = ref.current;
    if (!motion) { played.current = motionKey; return; }
    if (!button || played.current === motionKey) return;
    const animations: Animation[] = [];
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting) || played.current === motionKey) return;
      played.current = motionKey;
      observer.disconnect();
      button.querySelectorAll('.profile-ribbon__band').forEach((band, index) => {
        animations.push(band.animate([
          { opacity: 0, transform: `translateX(${index ? 14 : -14}px) scaleX(.92)` },
          { opacity: 1, transform: 'none' },
        ], { duration: 620, delay: index * 110, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
      });
      button.querySelectorAll('.profile-ribbon__shine').forEach((shine, index) => {
        animations.push(shine.animate([
          { opacity: 0, transform: 'translateX(0)' },
          { opacity: .75, offset: .2 },
          { opacity: .32, offset: .7 },
          { opacity: 0, transform: 'translateX(600px)' },
        ], { duration: 1150, delay: 320 + index * 120, easing: 'ease-in-out' }));
      });
    }, { threshold: .3 });
    observer.observe(button);
    return () => { observer.disconnect(); animations.forEach(animation => animation.cancel()); };
  }, [motion, motionKey]);
  const label = achievementLabel(item, i18n.language);
  const gold = ['tournament_champion', 'human_wins', 'perfect_match', 'correct_answers'].includes(item.family);
  return <button ref={ref} type="button" className={'profile-ribbon ' + className} data-tone={gold ? 'gold' : 'blue'} onClick={onOpen} aria-label={label}>
    <svg className="profile-ribbon__fold" viewBox="0 0 500 100" preserveAspectRatio="none" aria-hidden="true"><path d="m18 9 474 13-36 32L23 92 5 58l442-26Z" fill="var(--ribbon-fold)" /></svg>
    <span className="profile-ribbon__band profile-ribbon__band--name"><RibbonBand /><span className="profile-ribbon__name"><bdi dir="auto">{label}</bdi></span></span>
    <span className="profile-ribbon__band profile-ribbon__band--date"><RibbonBand lower /><span className="profile-ribbon__date">{item.earnedAt ? t('progression.earnedOn', { date: new Date(item.earnedAt).toLocaleDateString(i18n.language, { day: 'numeric', month: i18n.language.startsWith('uz') ? 'numeric' : 'short', year: 'numeric' }) }) : t('progression.earned')}</span></span>
  </button>;
}
