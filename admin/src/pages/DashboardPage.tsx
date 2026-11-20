import { getErrorMessage } from '../lib/errors';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDashboardSnapshot } from '../domains/dashboard/api';
import type { DashboardSnapshot } from '../domains/dashboard/contracts';
import { Button, EmptyState, PageHeader, Section, Spinner, StatCard } from '../components/ui';
import '../styles/dashboard.css';

export default function DashboardPage() {
  const { data, isLoading, error, refetch, isFetching } = useDashboardSnapshot();

  if (isLoading) {
    return <div className="flex h-64 items-center justify-center" role="status" aria-label="Loading dashboard"><Spinner size="lg" /></div>;
  }
  if (!data) {
    return <div className="page-shell"><PageHeader title="Dashboard" subtitle="Platform activity and daily operations." />
      <EmptyState title="Dashboard snapshot unavailable" subtitle={getErrorMessage(error, 'Refresh to load the dashboard.')}
        action={<Button loading={isFetching} onClick={() => void refetch()}>Retry</Button>} />
    </div>;
  }
  const { summary, jobsSummary, recentJobs, healthCheck, serverStatus, onlineStats, recentMatches, recentActions, warnings } = data;

  return <div className="page-shell dashboard-workspace">
    <PageHeader title="Operations center" eyebrow="Your daily overview" subtitle="Keep an eye on activity, content and the work that needs you."
      actions={<><span className={`dashboard-health ${healthCheck?.status === 'healthy' ? 'is-healthy' : 'is-attention'}`}><span aria-hidden="true" />{healthCheck?.status === 'healthy' ? 'Runtime healthy' : healthCheck?.status || 'Health unavailable'}</span><Button variant="secondary" loading={isFetching} onClick={() => void refetch()}>Refresh snapshot</Button></>} />
    {error && <div className="workspace-alert" role="status">Showing the last update. {getErrorMessage(error, "Refresh for the latest figures.")}</div>}

    <div className="admin-metric-strip grid-cols-2 lg:grid-cols-4">
      <StatCard title="Total users" value={summary.totalUsers} subtitle={`${summary.newUsersToday} new today`} icon={<UsersIcon />} />
      <StatCard title="Active users · 24h" value={summary.activeUsers24h} subtitle={`${summary.totalUsers > 0 ? ((summary.activeUsers24h / summary.totalUsers) * 100).toFixed(1) : '0'}% of all users`} icon={<ActivityIcon />} tone="success" />
      <StatCard title="Matches today" value={summary.matchesToday} subtitle={`${summary.totalMatches.toLocaleString()} played in total`} icon={<MatchIcon />} />
      <StatCard title="Question library" value={summary.totalQuestions} subtitle={`${summary.activeCategories} active topics`} icon={<QuestionIcon />} />
    </div>

    <div className="dashboard-columns">
      <Section title="Matches this week" subtitle="Daily match volume" actions={<span className="dashboard-caption">Last 7 days</span>}>
        {data.activity.length ? <ActivityChart data={data.activity} /> : <EmptyState title="No activity data available" subtitle="Activity will appear when match data is available." />}
      </Section>
      <Section title="Needs attention" actions={<span className="dashboard-caption">{warnings.length} {warnings.length === 1 ? 'notice' : 'notices'}</span>}>
        {warnings.length ? <ul className="dashboard-attention-list">{warnings.map(warning => <li key={warning.id} className={`dashboard-attention is-${warning.tone}`}>
          <span className="dashboard-attention__dot" aria-hidden="true" /><div><span className="dashboard-caption capitalize">{warning.tone === 'danger' ? 'Action needed' : warning.tone}</span><h3>{warning.title}</h3><p>{warning.description}</p></div>
        </li>)}</ul> : <EmptyState title="No active notices" subtitle="The latest snapshot has no warnings to review." />}
      </Section>
    </div>

    <div className="dashboard-columns">
      <Section title="Platform status" subtitle="Runtime and current game configuration">
        <div className="dashboard-status-row">
          <StatusCell label="Health" value={healthCheck?.status || 'Unknown'} detail={healthCheck ? `Version ${healthCheck.version}` : 'No health check response'} tone={healthCheck?.status === 'healthy' ? 'success' : 'warning'} />
          <StatusCell label={`Active in last ${onlineStats?.onlineWindowSeconds ?? 120}s`} value={onlineStats?.playersOnline ?? '—'} detail={`Active matches: ${onlineStats?.activeMatchesIsLowerBound ? '≥' : ''}${onlineStats?.activeMatches ?? '—'}`} tone="primary" />
          <StatusCell label="Match format" value={`${serverStatus?.config.questionsPerMatch ?? '—'} questions`} detail={`${serverStatus?.config.timePerQuestion ?? '—'} seconds per question`} tone="primary" />
        </div>
      </Section>
      <Section title="Jobs overview" actions={<Link to="/jobs" className="dashboard-text-link">Open jobs <span aria-hidden="true">→</span></Link>}>
        <div className="dashboard-job-summary" aria-label="Job status"><span><strong>{jobsSummary.activeJobs}</strong> Active</span><span><strong>{jobsSummary.failedJobs}</strong> Failed</span><span><strong>{jobsSummary.queuedJobs}</strong> Queued</span></div>
        {recentJobs.length ? <div className="dashboard-rows">{recentJobs.map(job => <JobRow key={`${job.kind}-${job.id}`} job={job} />)}</div> : <EmptyState title="No recent jobs" subtitle="Tracked jobs will appear here when work is started." />}
      </Section>
    </div>

    <Section title="Recent admin actions" subtitle="The latest changes across your workspace" actions={<Link to="/audit-log" className="dashboard-text-link">View audit log <span aria-hidden="true">→</span></Link>}>
      {recentActions.length ? <div className="admin-table-scroll"><table className="dashboard-activity-table"><thead><tr><th>When</th><th>Action</th><th>Area</th><th>By</th></tr></thead><tbody>{recentActions.map(action => <tr key={action.id}>
        <td><time dateTime={action.createdAt}>{new Date(action.createdAt).toLocaleString(undefined, {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time></td>
        <td><span className="font-semibold capitalize">{action.actionType.replace(/_/g, ' ')}</span>{action.targetId && <span className="dashboard-action-id" title={action.targetId}>{action.targetId}</span>}</td>
        <td>{action.targetType ? <span className="badge badge-info capitalize">{action.targetType}</span> : '—'}</td><td>{action.adminName}</td>
      </tr>)}</tbody></table></div> : <EmptyState title="No recent admin actions" subtitle="Recorded changes will appear here." />}
    </Section>

    <div className="dashboard-columns">
      <Section title="Recent matches" subtitle="Latest completed games" actions={<Link to="/matches" className="dashboard-text-link">View all <span aria-hidden="true">→</span></Link>}>
        {recentMatches.length ? <div className="dashboard-rows">{recentMatches.map(match => <MatchRow key={match.matchId} match={match} />)}</div> : <EmptyState title="No recent matches" subtitle="Completed games will appear here." />}
      </Section>
      <Section title="Quick actions" subtitle="Pick up your next task">
        <div className="dashboard-shortcuts">
          <Link to="/questions/new"><PlusIcon /><span><strong>Add a question</strong><small>Build the question library</small></span><span aria-hidden="true">→</span></Link>
          <Link to="/tournaments"><TournamentIcon /><span><strong>Manage tournaments</strong><small>Prepare and run competitions</small></span><span aria-hidden="true">→</span></Link>
          <Link to="/home-control"><HomeIcon /><span><strong>Edit Home</strong><small>Curate the player experience</small></span><span aria-hidden="true">→</span></Link>
          <Link to="/jobs"><BriefcaseIcon /><span><strong>Review jobs</strong><small>Follow progress and delivery</small></span><span aria-hidden="true">→</span></Link>
        </div>
      </Section>
    </div>
  </div>;
}

function StatusCell({label, value, detail, tone}: {label:string; value:string|number; detail:string; tone:'primary'|'success'|'warning'}) {
  return <div className="dashboard-status-cell"><p>{label}</p><strong className={tone === 'warning' ? 'text-amber-700' : 'text-primary-800'}>{value}</strong><small>{detail}</small></div>;
}

function MatchRow({ match }: { match: DashboardSnapshot['recentMatches'][number] }) {
  const isDraw = match.winnerId === null;
  const winner = match.winnerId === match.player1Id ? match.player1Name : match.player2Name;
  return <Link to={`/matches/${encodeURIComponent(match.matchId)}`} className="dashboard-match-row">
    <div className="min-w-0"><strong>{match.player1Name} <span className="dashboard-caption">vs</span> {match.player2Name}</strong><p><span className="capitalize">{match.category}</span><span> · </span>{isDraw ? 'Draw' : `${winner} won`}</p></div>
    <span className="dashboard-match-score">{match.player1Score} <span>:</span> {match.player2Score}</span><span className="dashboard-row-arrow" aria-hidden="true">→</span>
  </Link>;
}

function JobRow({job}:{job:DashboardSnapshot['recentJobs'][number]}) {
  const badge = job.status === 'failed' || job.status === 'cancelled' ? 'badge-error' : job.status === 'completed' || job.status === 'committed' ? 'badge-success' : job.status === 'validated' ? 'badge-info' : 'badge-warning';
  return <Link to={job.routePath} className="dashboard-job-row"><div className="min-w-0"><strong>{job.title}</strong><p>{job.label}</p><p>{job.detail}</p><small>Updated {job.updatedAt ? new Date(job.updatedAt).toLocaleString() : '—'}</small></div><span className={`badge ${badge}`}>{job.status.replace(/_/g,' ')}</span><span className="dashboard-row-arrow" aria-hidden="true">→</span></Link>;
}

function ActivityChart({data}:{data:DashboardSnapshot['activity']}) {
  const gradient = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(720);
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setChartWidth(Math.max(280, Math.round(entry.contentRect.width)));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  const max = Math.max(...data.map(day => day.matches), 4);
  const ceiling = Math.ceil(max / 4) * 4;
  const plotWidth = chartWidth - 76;
  const points = data.map((day, index) => ({...day,x:40 + (data.length === 1 ? plotWidth / 2 : index * plotWidth / (data.length - 1)),y:188 - Math.max(0, day.matches) / ceiling * 164}));
  const line = points.map((point,index) => `${index ? 'L' : 'M'}${point.x},${point.y}`).join(' ');
  return <div className="dashboard-chart" ref={containerRef}>
    <svg viewBox={`0 0 ${chartWidth} 230`} role="img" aria-label="Matches per day over the last seven days">
      <desc>{data.map(day => `${day.date}: ${day.matches} matches`).join('; ')}</desc>
      <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#86b987" stopOpacity=".3"/><stop offset="100%" stopColor="#86b987" stopOpacity=".02"/></linearGradient></defs>
      {[0,1,2,3,4].map(tick => <g key={tick}><line x1="40" y1={188-tick*41} x2={chartWidth-36} y2={188-tick*41} stroke="var(--admin-border)" strokeDasharray={tick ? '3 4' : undefined}/><text x="28" y={192-tick*41} textAnchor="end">{Math.round(ceiling*tick/4)}</text></g>)}
      <path d={`${line} L${points[points.length-1].x},188 L${points[0].x},188 Z`} fill={`url(#${gradient})`}/>
      <path d={line} fill="none" stroke="var(--admin-accent)" strokeWidth="2.5" strokeLinejoin="round"/>
      {points.map((point, index) => <g key={point.date}><circle cx={point.x} cy={point.y} r="4" fill="var(--admin-accent)" stroke="var(--admin-canvas)" strokeWidth="2"><title>{point.date}: {point.matches} matches</title></circle>{(chartWidth >= 450 || index % 2 === 0 || index === points.length - 1) && <text x={point.x} y="217" textAnchor="middle">{new Date(`${point.date.slice(0,10)}T12:00:00`).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</text>}</g>)}
    </svg>
    <details className="dashboard-chart-details"><summary>View daily counts</summary><table><caption className="sr-only">Daily match counts</caption><thead><tr><th>Date</th><th>Matches</th></tr></thead><tbody>{data.map(day => <tr key={day.date}><td>{day.date}</td><td>{day.matches.toLocaleString()}</td></tr>)}</tbody></table></details>
  </div>;
}

function UsersIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4.354a4 4 0 110 5.292M15 21H3v-1a6 6 0 0112 0v1zm0 0h6v-1a6 6 0 00-9-5.197M13 7a4 4 0 11-8 0 4 4 0 018 0z" />
    </svg>
  );
}

function ActivityIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
    </svg>
  );
}

function MatchIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function QuestionIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function PlusIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
    </svg>
  );
}

function TournamentIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
    </svg>
  );
}

function HomeIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10.5L12 3l9 7.5M5.25 9.75V21h13.5V9.75" />
    </svg>
  );
}

function BriefcaseIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2m-9 4h12m-13 9h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v9a2 2 0 002 2z" />
    </svg>
  );
}
