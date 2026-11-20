import { getErrorMessage } from '../../lib/errors';
import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { fairPlayStatusLabels, type FairPlayCase, type FairPlayHealth } from './contracts';
import { fairPlayDate } from './format';
import { useAdminAuthStore } from '../../stores/authStore';
import { hasCapability } from '../../lib/permissions';
import './fair-play.css';

export function FairPlayStatus({ item }: { item: FairPlayCase }) {
  return <span className={'fair-play-status fair-play-status--' + item.status}>{item.resolution
    ? item.resolution === 'cleared' ? 'Cleared' : 'Concern confirmed' : fairPlayStatusLabels[item.status]}</span>;
}
export function FairPlayHealthLine({ health }: { health: FairPlayHealth }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);
  const stale = health.stale || !health.lastSuccessAt || now - new Date(health.lastSuccessAt).getTime() > 300_000;
  const behind = stale || health.status !== 'ready' || health.failedSources > 0 || health.failedSubjects > 0
    || health.pendingSources > 0 || health.pendingSubjects > 0;
  return <div className={'fair-play-health' + (behind ? ' fair-play-health--stale' : '')} role="status">
    <p>{health.status === 'unavailable' ? 'Evidence scanner unavailable.' : stale ? 'Evidence scanner needs attention.' : 'Evidence scanner active.'}
      {' '}Last successful scan: {fairPlayDate(health.lastSuccessAt)}.</p>
    {(health.pendingSources > 0 || health.failedSources > 0) && <p>{health.pendingSources} pending sources · {health.failedSources} sources awaiting retry.
      {health.oldestPendingAt && <> Oldest pending: {fairPlayDate(health.oldestPendingAt)}.</>}</p>}
    {(health.pendingSubjects > 0 || health.failedSubjects > 0) && <p>{health.pendingSubjects} players awaiting analysis · {health.failedSubjects} analyses need attention.</p>}
    {health.lastError && <p>{getErrorMessage(health.lastError, 'The last check failed. Refresh worker status.')}</p>}
    {behind && <p>The queue may be incomplete. Normal matches continue.</p>}
  </div>;
}
export function FairPlayProfileLink({ userId, name }: { userId: string; name: string }) {
  const admin = useAdminAuthStore(state => state.admin);
  if (!hasCapability(admin?.capabilities, 'users.view')) return <span>{name}</span>;
  return <Link className="fair-play-link" to={'/users/' + encodeURIComponent(userId)}>{name} <span aria-hidden="true">↗</span></Link>;
}
