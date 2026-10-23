import { NavLink } from 'react-router-dom';
import { getAdminRouteNavGroups } from '../../lib/adminRoutes';
import { hasCapability } from '../../lib/permissions';
import { useAdminAuthStore } from '../../stores/authStore';
import Modal from '../Modal';

export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  return <>
    <aside className="admin-sidebar"><Navigation /></aside>
    <Modal open={open} onClose={onClose} closeOnBackdrop ariaLabel="Admin navigation" className="admin-navigation-dialog">
      <Navigation onNavigate={onClose} />
    </Modal>
  </>;
}

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  const { admin } = useAdminAuthStore();
  const { main, settings } = getAdminRouteNavGroups();
  const capabilities = admin?.capabilities || [];

  const iconByPath: Record<string, ({ className }: { className?: string }) => JSX.Element> = {
    '/dashboard': DashboardIcon,
    '/progression': ProgressionIcon,
    '/jobs': JobsIcon,
    '/tournaments': TournamentIcon,
    '/seasons': SeasonIcon,
    '/questions': QuestionsIcon,
    '/users': UsersIcon,
    '/matches': MatchesIcon,
    '/analytics': AnalyticsIcon,
    '/bans': BansIcon,
    '/reports': ReportsIcon,
    '/fair-play': FairPlayIcon,
    '/community': UsersIcon,
    '/categories': CategoriesIcon,
    '/rank-tiers': RankTierIcon,
    '/referral-codes': ReferralCodeIcon,
    '/ai-questions': AiQuestionsIcon,
    '/game-settings': GameSettingsIcon,
    '/home-control': HomeControlIcon,
    '/announcements': AnnouncementIcon,
    '/audit-log': AuditLogIcon,
  };

  const availableRoutes = [...main, ...settings].filter((route) => (
    !route.requiredCapabilities || route.requiredCapabilities.every((capability) => hasCapability(capabilities, capability))
  ));
  const groups = [
    { label: 'Overview', paths: ['/dashboard', '/analytics'] },
    { label: 'Content', paths: ['/questions', '/categories', '/ai-questions', '/announcements', '/home-control'] },
    { label: 'Players', paths: ['/users', '/progression', '/referral-codes'] },
    { label: 'Competition', paths: ['/seasons', '/tournaments', '/matches', '/rank-tiers'] },
    { label: 'Moderation', paths: ['/reports', '/fair-play', '/community', '/bans'] },
    { label: 'Platform', paths: ['/game-settings', '/jobs', '/audit-log'] },
  ];

  return (
    <div className="admin-sidebar__inner">
        <div className="admin-brand">
          <span className="admin-brand__mark" aria-hidden="true">bk<span>.</span></span>
          <div><strong>Administration</strong><span>Beneficial Knowledge</span></div>
          {onNavigate && <button type="button" aria-label="Close navigation" className="admin-icon-button" onClick={onNavigate}>×</button>}
        </div>

        {/* Navigation */}
        <nav className="admin-sidebar__nav" aria-label="Main navigation">
          {groups.map(group => {
            const routes = group.paths.flatMap(path => availableRoutes.filter(route => route.path === path));
            if (!routes.length) return null;
            return <div className="admin-nav-group" key={group.label}>
              <p className="admin-nav-group__label">{group.label}</p>
              {routes.map((item) => {
            const Icon = iconByPath[item.path];
            return (
              <NavLink
                key={item.path}
                to={item.path}
                onClick={onNavigate}
                className={({ isActive }) =>
                  `admin-nav-link${isActive ? ' is-active' : ''}`
                }
              >
                {Icon ? <Icon className="h-[18px] w-[18px] flex-shrink-0" /> : null}
                {item.label}
              </NavLink>
            );
              })}
            </div>;
          })}
        </nav>

        {/* Admin info at bottom */}
        <div className="admin-sidebar__account">
          <span className="admin-avatar">{admin?.displayName?.[0]?.toUpperCase() || 'A'}</span>
          <div className="min-w-0"><strong className="truncate">{admin?.displayName || 'Admin'}</strong><span>{(admin?.adminLevel || 'admin').replace('_', ' ')}</span></div>
        </div>
    </div>
  );
}

// Icon components
function AnnouncementIcon({ className }: { className?: string }) {
  return <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="m15 4-8 4H4v8h3l8 4V4Zm0 5h2a3 3 0 0 1 0 6h-2M7 16l1 5h3l-1-3" />
  </svg>;
}

function FairPlayIcon({ className }: { className?: string }) {
  return <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 3 4 6v5c0 5 4 8 8 10 4-2 8-5 8-10V6l-8-3Zm-3 9 2 2 4-4" />
  </svg>;
}

function DashboardIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
    </svg>
  );
}

function JobsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7h16M4 12h10M4 17h7m9-12v4m0 4v6" />
    </svg>
  );
}

function QuestionsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function UsersIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
    </svg>
  );
}

function MatchesIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function CategoriesIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
    </svg>
  );
}

function BansIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
    </svg>
  );
}

function TournamentIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M8 3h8v7a4 4 0 01-8 0V3zm8 2h4v3a4 4 0 01-4 4M8 5H4v3a4 4 0 004 4m4 2v6m-4 1h8" />
    </svg>
  );
}

function ProgressionIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M4 19h16M5 14l5-5 4 3 6-8m-5 0h5v5" />
  </svg>;
}

function ReportsIcon({ className }: { className?: string }) {
  return <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M5 21V3m0 1h13l-3 4 3 4H5" />
  </svg>;
}

function SeasonIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
  );
}

function AnalyticsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
  );
}

function RankTierIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
    </svg>
  );
}

function HomeControlIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
    </svg>
  );
}

function AuditLogIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  );
}

function GameSettingsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function ReferralCodeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" />
    </svg>
  );
}

function AiQuestionsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.75 17L8 21l-1.75-4L2 15.25l4.25-1.75L8 9l1.75 4.5L14 15.25 9.75 17zM16 8l1.2 2.8L20 12l-2.8 1.2L16 16l-1.2-2.8L12 12l2.8-1.2L16 8zM19 3l.6 1.4L21 5l-1.4.6L19 7l-.6-1.4L17 5l1.4-.6L19 3z" />
    </svg>
  );
}
