import '../domains/operations/operations.css';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Button, PageHeader } from '../components/ui';
import { useRBAC } from '../hooks/useRBAC';
import { useCommunityRead, useCommunityScope } from '../domains/community/api';
import { overviewSchema } from '../domains/community/contracts';
import { Queue } from '../domains/community/Queue';
import { Detail } from '../domains/community/Detail';
import { Policy } from '../domains/community/Policy';
import { Restrictions } from '../domains/community/Restrictions';
function CommunityWorkspace() {
  const { can } = useRBAC(); const { targetType, targetId } = useParams(); const [params] = useSearchParams(); const tab = params.get('tab') || 'queue';
  const overview = useCommunityRead({ view: 'overview' }, overviewSchema, can('community.view'));
  if (!can('community.view')) return <p data-feedback="notice" role="alert">Your session does not include access to community moderation.</p>;
  return <div className="page-shell operations-page">
    <PageHeader title={targetId ? 'Community content review' : 'Community'} subtitle="Review posts and comments, preserve evidence and manage community access." />
    {!targetId && <>
      {overview.isPending && <p role="status">Loading community status…</p>}
      {overview.error && <p data-feedback="warning" role="alert" className="text-sm text-amber-800">Community status is unavailable. <Button variant="ghost" onClick={() => void overview.refetch()}>Retry status</Button></p>}
      {overview.data && <div className="operations-status-strip"><strong>{overview.data.enabled ? overview.data.writeEnabled ? 'Community live' : 'Read only' : 'Community disabled'}</strong>{Object.entries(overview.data.stats).map(([name, value]) => <span key={name} className="capitalize">{name}: {value.toLocaleString()}</span>)}</div>}
      <nav aria-label="Community sections" className="admin-tabs">{[['queue', 'Moderation queue'], ['policy', 'Community policy'], ...(can('community.restrict') ? [['restrictions', 'Account policies']] : [])].map(([value, label]) => <Link key={value} aria-current={tab === value ? 'page' : undefined} className={'btn ' + (tab === value ? 'btn-primary' : 'btn-secondary')} to={'/community?tab=' + value}>{label}</Link>)}</nav>
    </>}
    {targetId ? targetType === 'post' || targetType === 'comment' ? <Detail key={targetType + targetId} targetType={targetType} targetId={targetId} /> : <p data-feedback="notice" role="alert">Unknown content type.</p> : tab === 'policy' ? <Policy /> : tab === 'restrictions' ? <Restrictions /> : <Queue />}
  </div>;
}
export default function CommunityPage() {
  const scope = useCommunityScope();
  return <CommunityWorkspace key={scope || 'signed-out'} />;
}
