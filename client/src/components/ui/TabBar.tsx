import { prefetchScreen } from '../../lib/screen-loaders';
import { forwardRef } from 'react';
import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import { useIconMotion } from '../../hooks/useIconMotion';
import { TopicsIcon, BoltIcon, FeedIcon, UsersIcon } from './Icons';

export type TabId = 'play' | 'topics' | 'leaderboard' | 'tournaments' | 'friends' | 'profile' | 'activity';
interface TabBarProps {
  activeTab: TabId;
  onTabChange: (tab: TabId) => void;
  className?: string;
  badges?: Partial<Record<TabId, number>>;
  onPlayPress?: () => void;
  playButtonEnabled?: boolean;
  showFloatingPlay?: boolean;
}
export const TabBar = forwardRef<HTMLDivElement, TabBarProps>(
  ({ activeTab, onTabChange, onPlayPress, playButtonEnabled = true, className = '', badges = {} }, ref) => {
    const { t } = useTranslation();
    const motionEnabled = useMotionEnabled();
    const motionRef = useIconMotion(activeTab, 'navigation');
    const item = (id: TabId, label: string, icon: React.ReactNode) => {
      const isCurrent = activeTab === id || (activeTab === 'profile' && id === 'play');
      return (
        <button
          key={id}
          className="discovery-nav__item"
          data-sound="navigate"
          aria-current={isCurrent ? 'page' : undefined}
          onPointerEnter={() => prefetchScreen(id)}
          onPointerDown={() => prefetchScreen(id)}
          onFocus={() => prefetchScreen(id)}
          onClick={() => onTabChange(id)}
        >
          {icon}
          <span>{label}</span>
          {!!badges[id] && <small>{badges[id]}</small>}
          {isCurrent && (
            <motion.span
              className="discovery-nav__indicator"
              layoutId={motionEnabled ? 'discovery-nav-current' : undefined}
              initial={false}
              transition={motionEnabled ? { type: 'spring', stiffness: 480, damping: 38, mass: 0.7 } : { duration: 0 }}
              aria-hidden="true"
            />
          )}
        </button>
      );
    };
    return (
      <div ref={element => { motionRef.current = element; if (typeof ref === 'function') ref(element); else if (ref) ref.current = element; }} className={'discovery-nav ' + className}>
        <nav aria-label={t('discovery.mainNavigation')}>
          {item(
            'play',
            t('discovery.home'),
            <svg
              width="23"
              height="23"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="m3 10 9-7 9 7v10H3V10Z" strokeLinejoin="round" />
              <path d="M9 20v-7h6v7" />
            </svg>
          )}
          {item('friends', t('discovery.people'), <UsersIcon size={25} />)}
          <button
            className="discovery-nav__play"
            aria-label={t('discovery.letsPlay')}
            onClick={onPlayPress}
            disabled={!playButtonEnabled}
          >
            <span>
              <BoltIcon size={34} />
            </span>
            <small>{t('discovery.play')}</small>
          </button>
          {item('topics', t('discovery.topics'), <TopicsIcon size={25} />)}
          {item('activity', t('reference.activity'), <FeedIcon size={25} />)}
        </nav>
      </div>
    );
  }
);
TabBar.displayName = 'TabBar';
export const TabBarLegacy = TabBar;
export default TabBar;
