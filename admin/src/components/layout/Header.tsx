import { Link, useLocation } from 'react-router-dom';
import { getAdminRouteMatch, getAdminRouteNavGroups } from '../../lib/adminRoutes';
import { useAdminAuthStore } from '../../stores/authStore';
import { Button } from '../ui';

export default function Header({ onOpenCommandPalette, onOpenNavigation }: {
  onOpenCommandPalette: () => void; onOpenNavigation: () => void;
}) {
  const { admin, logout } = useAdminAuthStore();
  const { pathname } = useLocation();
  const currentRoute = getAdminRouteMatch(pathname);
  const groups = getAdminRouteNavGroups();
  const parentRoute = currentRoute?.navPath
    ? [...groups.main, ...groups.settings].find(route => route.path === currentRoute.navPath) : null;
  return (
    <header className="admin-topbar">
      <div className="admin-topbar__location">
        <button type="button" className="admin-icon-button admin-menu-button" aria-label="Open navigation" onClick={onOpenNavigation}>
          <svg aria-hidden="true" width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeWidth="1.75" strokeLinecap="round" d="M4 6h16M4 12h16M4 18h16" /></svg>
        </button>
        <nav aria-label="Breadcrumb" className="admin-breadcrumb">
          <Link to="/dashboard" className="admin-breadcrumb__root">Workspace</Link>
          {parentRoute && <><span aria-hidden="true">/</span><Link to={parentRoute.path}>{parentRoute.label}</Link></>}
          <span aria-hidden="true">/</span>
          <span aria-current="page">{currentRoute?.label || 'Administration'}</span>
        </nav>
      </div>
      <div className="admin-topbar__actions">
        <button type="button" className="admin-search-shortcut" aria-label="Open command palette" onClick={onOpenCommandPalette}>
          <SearchIcon className="h-4 w-4" /><span>Search pages</span><kbd>Ctrl K</kbd>
        </button>
        <div className="admin-topbar__identity">
          <span className="admin-avatar" aria-hidden="true">{admin?.displayName?.[0]?.toUpperCase() || 'A'}</span>
          <span className="admin-topbar__role">{(admin?.adminLevel || 'admin').replace('_', ' ')}</span>
        </div>
        <Button variant="ghost" size="sm" aria-label="Logout" onClick={logout} leftIcon={<LogoutIcon className="h-4 w-4" />}>
          <span className="hidden sm:inline">Log out</span>
        </Button>
      </div>
    </header>
  );
}

function LogoutIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"
      />
    </svg>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="m21 21-4.35-4.35M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z" />
    </svg>
  );
}
