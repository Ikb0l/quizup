import { forwardRef } from 'react';
import { useTranslation } from 'react-i18next';
import { TopicsIcon, BoltIcon, BellIcon, UsersIcon } from './Icons';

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
    const item = (id: TabId, label: string, icon: React.ReactNode) => (
      <button
        key={id}
        className="discovery-nav__item"
        aria-current={activeTab === id || (activeTab === 'profile' && id === 'play') ? 'page' : undefined}
        onClick={() => onTabChange(id)}
      >
        {icon}
        <span>{label}</span>
        {!!badges[id] && <small>{badges[id]}</small>}
      </button>
    );
    return (
      <div ref={ref} className={'discovery-nav ' + className}>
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
          {item('activity', t('reference.activity'), <BellIcon size={25} />)}
        </nav>
      </div>
    );
  }
);
TabBar.displayName = 'TabBar';
export const TabBarLegacy = TabBar;
export default TabBar;
