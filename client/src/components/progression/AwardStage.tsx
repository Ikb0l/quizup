import { useEffect, useRef, type ReactNode } from 'react';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import '../../styles/award-stage.css';

/** One finite reveal, when visible. Remounting with a new key is an explicit replay. */
export function AwardStage({ children, animate = false, family, cinematic = false, className = '' }: { children: ReactNode; animate?: boolean; family?: string; cinematic?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const played = useRef(false);
  const motion = useMotionEnabled();
  useEffect(() => {
    const stage = ref.current;
    if (!stage || !animate || !motion || played.current || typeof stage.animate !== 'function'
      || stage.closest('.reduced-motion, [data-reduced-motion=true]')) return;
    const animations: Animation[] = [];
    const run = (selector: string, frames: Keyframe[], options: KeyframeAnimationOptions = {}) => {
      stage.querySelectorAll<HTMLElement | SVGElement>(selector).forEach((node, index) => {
        animations.push(node.animate(frames, { duration: 1000, easing: 'cubic-bezier(.18,.75,.25,1)', fill: 'backwards', ...options, delay: Number(options.delay || 0) + index * 45 }));
      });
    };
    const start = () => {
      if (played.current || document.hidden) return;
      played.current = true;
      run('.award-stage__artifact', [{ opacity: 0, transform: 'translateY(35px) scale(.72)' }, { opacity: 1, transform: 'translateY(-4px) scale(1.035)', offset: .7 }, { opacity: 1, transform: 'none' }], { duration: cinematic ? 1600 : 1100, delay: cinematic ? 280 : 100 });
      if (cinematic) {
        run('.award-stage__beam', [{ opacity: 0, transform: 'scaleX(.25)' }, { opacity: .8, transform: 'scaleX(1)', offset: .5 }, { opacity: .3, transform: 'none' }], { duration: 2400 });
        run('.award-stage__wave', [{ opacity: 0, transform: 'scale(.25)' }, { opacity: .65, offset: .25 }, { opacity: 0, transform: 'scale(1.4)' }], { delay: 650, duration: 1700 });
        run('.award-art__plinth', [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { delay: 350, duration: 800 });
        run('.award-stage__glint', [{ opacity: 0, transform: 'translateX(-130px) rotate(-25deg)' }, { opacity: .7, offset: .5 }, { opacity: 0, transform: 'translateX(150px) rotate(-25deg)' }], { delay: 900, duration: 1400 });
        run('.award-art__orbit', [{ opacity: 0, transform: 'rotate(-35deg) scale(.7)' }, { opacity: 1, transform: 'none' }], { duration: 2100, delay: 400 });
        run('.progression-portrait__frame', [{ opacity: 0, transform: 'rotate(-35deg) scale(1.35)' }, { opacity: 1, transform: 'none' }], { duration: 1600, delay: 450 });
        run('.progression-cover-art', [{ clipPath: 'inset(0 48%)', opacity: .25 }, { clipPath: 'inset(0 0)', opacity: 1 }], { duration: 1500, delay: 350 });
        run('.award-title-object > strong', [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { delay: 650, duration: 1300 });
        // A brief, quiet afterglow settles completely; galleries never run this loop.
        run('.award-art__jewel', [{ opacity: 1 }, { opacity: .6 }, { opacity: 1 }], { delay: 2800, duration: 2200, iterations: 2, fill: 'none' });
      }
      run('.award-stage__halo', [{ opacity: 0, transform: 'scale(.55)' }, { opacity: .7, transform: 'scale(1.05)', offset: .65 }, { opacity: .28, transform: 'none' }], { duration: 1800 });
      run('.award-stage__spark', [{ opacity: 0, transform: 'translateY(9px) scale(.3)' }, { opacity: .85, transform: 'translateY(-4px) scale(1)', offset: .5 }, { opacity: 0, transform: 'translateY(-15px) scale(.4)' }], { duration: 1600, delay: 350 });
      run('.award-art__spark, .award-art__jewel', [{ opacity: .2, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1.15)', offset: .55 }, { opacity: 1, transform: 'none' }], { duration: 1000, delay: 650 });
      if (!cinematic) run('.award-art__orbit', [{ opacity: 0 }, { opacity: 1 }], { duration: 1200, delay: 400 });
      if (family === 'first_completion') run('.award-art__door', [{ transform: 'scaleX(1.55)' }, { transform: 'scaleX(.92)', offset: .8 }, { transform: 'none' }], { delay: 350 });
      if (family === 'completed_sessions') run('.award-art__pages', [{ transform: 'scaleY(.18)' }, { transform: 'none' }], { delay: 350, duration: 900 });
      if (family === 'correct_answers') run('.award-art__flame', [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, transform: 'scale(1.15)', offset: .7 }, { opacity: 1, transform: 'none' }], { delay: 500, duration: 1100 });
      if (family === 'learning_days') run('.award-art__leaf', [{ transform: 'scale(.05) rotate(-18deg)' }, { transform: 'none' }], { delay: 350, duration: 750 });
      if (family === 'topic_breadth') run('.award-art__needle', [{ transform: 'rotate(-110deg)' }, { transform: 'rotate(12deg)', offset: .7 }, { transform: 'none' }], { delay: 250, duration: 1400 });
      if (family === 'perfect_match') run('.award-art__facets', [{ transform: 'scale(.75) rotate(-15deg)' }, { transform: 'none' }], { delay: 250, duration: 1200 });
      if (family === 'corrected_items') run('.award-art__repair path', [{ strokeDasharray: '1', strokeDashoffset: '1' }, { strokeDasharray: '1', strokeDashoffset: '0' }], { delay: 450, duration: 1300, easing: 'ease-in-out' });
      if (family === 'tournament_debut') run('.award-art__banner', [{ transform: 'scaleX(.2) rotate(-10deg)' }, { transform: 'none' }], { delay: 350, duration: 1100 });
    };
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { start(); observer.disconnect(); } }, { threshold: .35 });
    observer.observe(stage);
    return () => { observer.disconnect(); animations.forEach(animation => animation.cancel()); };
  }, [animate, family, motion, cinematic]);
  return <div ref={ref} className={'award-stage ' + (cinematic ? 'award-stage--cinematic ' : '') + className} data-motion={motion ? 'allowed' : 'reduced'} aria-hidden="true">
    {cinematic && <><span className="award-stage__beam" /><span className="award-stage__wave" /><span className="award-stage__glint" /></>}
    <span className="award-stage__halo" />
    <svg className="award-stage__orbits" viewBox="0 0 320 260" fill="none"><ellipse cx="160" cy="143" rx="112" ry="87" /><ellipse cx="160" cy="143" rx="128" ry="101" /><path d="M25 143h13m244 0h13M160 29v13m0 202v10" /></svg>
    {[0, 1, 2, 3, 4, 5].map(index => <span className="award-stage__spark" data-spark={index} key={index} />)}
    <div className="award-stage__artifact">{children}</div>
  </div>;
}
