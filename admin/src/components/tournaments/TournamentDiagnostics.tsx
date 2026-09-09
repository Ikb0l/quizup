import { useId, useRef, useState } from 'react';
import {
  useRecoverTournamentProgressMutation,
  useTournamentProgressQuery,
} from '../../domains/tournaments/api';
import type { TournamentProgressSnapshot } from '../../domains/tournaments/contracts';
import { useRBAC } from '../../hooks/useRBAC';
import { confirmAction } from '../../lib/confirm';
import { getErrorMessage } from '../../lib/errors';
import { toastError, toastSuccess } from '../../lib/toast';
import { Button, Input, cn } from '../ui';

type DiagnosticMatch = TournamentProgressSnapshot['matches'][number];
type MatchFilter = 'attention' | 'ready' | 'live' | 'all';

interface TournamentDiagnosticsProps {
  tournamentId: string;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
}

const PAGE_SIZE = 12;
const settledStatuses = new Set(['completed', 'forfeit', 'bye']);
const runtimeLabels: Record<DiagnosticMatch['runtimeState'], string> = {
  live: 'Runtime live',
  missing: 'Runtime missing',
  unknown: 'Runtime unverified',
  starting: 'Runtime starting',
  none: 'No active runtime',
};

function Timestamp({ value }: { value: string | null }) {
  if (!value) return <span>Not recorded</span>;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return <span>Unavailable</span>;
  return (
    <time dateTime={value} title={date.toISOString()}>
      {date.toLocaleString()}
    </time>
  );
}

function bracketLabel(match: DiagnosticMatch) {
  if (match.bracketType === 'grand_final')
    return match.matchNumber === 2 ? 'Grand final reset' : 'Grand final';
  if (match.bracketType === 'losers') return `Lower bracket · Round ${match.roundNumber}`;
  if (match.bracketType === 'winners') return `Winners bracket · Round ${match.roundNumber}`;
  return `${match.bracketType.replace(/_/g, ' ')} · Round ${match.roundNumber}`;
}

function Player({ player, active }: { player: DiagnosticMatch['player1']; active: boolean }) {
  if (!player) return <span className="text-sm text-slate-500">Awaiting participant</span>;
  return (
    <div className="min-w-0">
      <p className="break-words text-sm font-semibold text-slate-900 [overflow-wrap:anywhere]">
        {player.displayName}
        {player.isBot && (
          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
            Bot
          </span>
        )}
      </p>
      <p className={cn('mt-1 text-xs', active && player.ready ? 'text-emerald-700' : 'text-slate-600')}>
        {active ? (player.ready ? 'Ready' : 'Not ready') : player.status.replace(/_/g, ' ')}
      </p>
    </div>
  );
}

function MatchRow({ match, readinessTimeoutMs }: { match: DiagnosticMatch; readinessTimeoutMs: number }) {
  const warning = match.severity === 'warning';
  const readySince = match.readyAt ? Date.parse(match.readyAt) : NaN;
  const readinessDeadline = Number.isFinite(readySince)
    ? new Date(readySince + readinessTimeoutMs).toISOString()
    : null;

  return (
    <li className="min-w-0 p-4 sm:p-5">
      <article aria-label={`${bracketLabel(match)}, match ${match.matchNumber}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              {bracketLabel(match)}
            </h3>
            <p className="mt-1 text-sm font-semibold text-slate-900">Match {match.matchNumber}</p>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs font-medium">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 capitalize text-slate-700">
              {match.status.replace(/_/g, ' ')}
            </span>
            <span
              className={cn(
                'rounded-full px-2.5 py-1',
                match.runtimeState === 'live'
                  ? 'bg-emerald-50 text-emerald-800'
                  : match.runtimeState === 'missing' || match.runtimeState === 'unknown'
                    ? 'bg-amber-50 text-amber-800'
                    : 'bg-slate-100 text-slate-600'
              )}
            >
              {runtimeLabels[match.runtimeState]}
            </span>
          </div>
        </div>

        <div className="mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-3">
          <Player player={match.player1} active={match.status === 'ready'} />
          <div className="text-center">
            <p
              className="whitespace-nowrap text-lg font-semibold tabular-nums text-slate-900"
              aria-label={`Series score ${match.seriesWinsPlayer1} to ${match.seriesWinsPlayer2}`}
            >
              {match.seriesWinsPlayer1}
              <span className="px-2 text-slate-400">–</span>
              {match.seriesWinsPlayer2}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">Best of {match.bestOf}</p>
          </div>
          <Player player={match.player2} active={match.status === 'ready'} />
        </div>

        <p
          className={cn(
            'mt-4 rounded-lg border px-3 py-2.5 text-sm leading-relaxed',
            warning
              ? 'border-amber-200 bg-amber-50 text-amber-900'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          )}
        >
          {warning && <span className="font-semibold">Needs attention. </span>}
          {match.explanation}
        </p>
        {match.status === 'ready' && readinessDeadline && (
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            Recorded readiness deadline: <Timestamp value={readinessDeadline} />
          </p>
        )}

        <details className="group mt-3 text-xs text-slate-600">
          <summary className="w-fit cursor-pointer rounded py-1 font-medium text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-600">
            Match details
          </summary>
          <dl className="mt-3 grid min-w-0 gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-slate-500">Ready since</dt>
              <dd className="mt-1">
                <Timestamp value={match.readyAt} />
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Started</dt>
              <dd className="mt-1">
                <Timestamp value={match.startedAt} />
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Last activity</dt>
              <dd className="mt-1">
                <Timestamp value={match.lastActivityAt} />
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Recorded games</dt>
              <dd className="mt-1 tabular-nums">{match.seriesGameCount}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Match ID</dt>
              <dd className="mt-1 break-all font-mono">{match.id}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Runtime ID</dt>
              <dd className="mt-1 break-all font-mono">{match.runtimeId || 'None'}</dd>
            </div>
          </dl>
        </details>
      </article>
    </li>
  );
}

export default function TournamentDiagnostics({
  tournamentId,
  busy,
  onBusyChange,
}: TournamentDiagnosticsProps) {
  const headingId = useId();
  const searchId = useId();
  const recoveryHintId = useId();
  const query = useTournamentProgressQuery(tournamentId);
  const recoveryMutation = useRecoverTournamentProgressMutation();
  const { canPerform } = useRBAC();
  const requested = useRef(false);
  const [recoveryRequested, setRecoveryRequested] = useState(false);
  const [filter, setFilter] = useState<MatchFilter>('attention');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const snapshot = query.data;
  const matches = snapshot?.matches || [];
  const attention = matches.filter((match) => match.severity === 'warning').length;
  const ready = matches.filter((match) => match.status === 'ready').length;
  const live = matches.filter((match) => match.runtimeState === 'live').length;
  const settled = matches.filter((match) => settledStatuses.has(match.status)).length;
  const activeLocks = snapshot?.locks.filter((lock) => lock.active).length || 0;
  const canRecover = canPerform('repair_tournament_best_of');
  const queryText = search.trim().toLocaleLowerCase();
  const filtered = matches.filter((match) => {
    if (filter === 'attention' && match.severity !== 'warning') return false;
    if (filter === 'ready' && match.status !== 'ready') return false;
    if (filter === 'live' && match.runtimeState !== 'live') return false;
    return (
      !queryText ||
      [match.player1?.displayName, match.player2?.displayName, match.id]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase()
        .includes(queryText)
    );
  });
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const visibleMatches = filtered.slice(pageStart, pageStart + PAGE_SIZE);
  const filters: { key: MatchFilter; label: string; count: number }[] = [
    { key: 'attention', label: 'Needs attention', count: attention },
    { key: 'ready', label: 'Ready', count: ready },
    { key: 'live', label: 'Live', count: live },
    { key: 'all', label: 'All matches', count: matches.length },
  ];

  async function runProgressionCheck() {
    if (requested.current || busy || !snapshot?.recovery.allowed || !canRecover || query.isError) return;
    requested.current = true;
    setRecoveryRequested(true);
    onBusyChange(true);
    try {
      if (
        !(await confirmAction({
          title: 'Run progression check?',
          message:
            'Ask the server to process eligible completed rounds and pending advancement for this tournament using recorded results. Existing games keep running. An active operation may defer this check until its lock is released.',
          confirmLabel: 'Run check',
        }))
      )
        return;
      const result = await recoveryMutation.mutateAsync(tournamentId);
      toastSuccess(result.message);
    } catch (error) {
      toastError('Could not confirm the progression check: ' + getErrorMessage(error));
    } finally {
      requested.current = false;
      setRecoveryRequested(false);
      onBusyChange(false);
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <header className="rounded-t-2xl bg-slate-900 p-4 text-white sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-slate-300">
              Tournament operations
            </p>
            <h2 id={headingId} className="text-lg font-semibold text-white">
              Tournament diagnostics
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-300">
              Readiness, series progress and runtime health, checked by the server.
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void query.refetch()}
            disabled={query.isFetching || recoveryRequested}
          >
            {query.isFetching ? 'Refreshing diagnostics…' : 'Refresh diagnostics'}
          </Button>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-slate-300">
          {snapshot ? (
            <>
              Snapshot: <Timestamp value={snapshot.checkedAt} /> ·{' '}
            </>
          ) : null}
          Updates every 15 seconds while visible.
        </p>
      </header>

      {query.isError && (
        <div
          role="alert"
          className="m-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-900 sm:m-5"
        >
          <p className="font-semibold">
            {snapshot ? 'Diagnostics are out of date' : 'Diagnostics could not be loaded'}
          </p>
          <p className="mt-1 break-words">
            {getErrorMessage(query.error)}.{' '}
            {snapshot
              ? 'Showing the last received snapshot. Refresh before requesting a progression check.'
              : 'Use Refresh diagnostics to try again.'}
          </p>
        </div>
      )}

      {!snapshot && !query.isError && (
        <p role="status" className="p-5 text-sm text-slate-600">
          Loading server diagnostics…
        </p>
      )}

      {snapshot && (
        <>
          <div className="p-4 sm:p-5">
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                {
                  label: 'Needs attention',
                  value: attention,
                  description: 'Server warnings',
                  warning: attention > 0,
                },
                {
                  label: 'Awaiting play',
                  value: ready,
                  description: 'Ready bracket matches',
                  warning: false,
                },
                { label: 'Live games', value: live, description: 'Verified active runtimes', warning: false },
                {
                  label: 'Resolved matches',
                  value: settled,
                  description: `Of ${matches.length} bracket matches`,
                  warning: false,
                },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className={cn(
                    'min-w-0 rounded-xl border p-3',
                    stat.warning ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50'
                  )}
                >
                  <dt className="text-xs font-medium text-slate-600">{stat.label}</dt>
                  <dd
                    className={cn(
                      'mt-2 text-2xl font-semibold tabular-nums',
                      stat.warning ? 'text-amber-900' : 'text-slate-900'
                    )}
                  >
                    {stat.value}
                  </dd>
                  <dd className="mt-1 text-xs leading-relaxed text-slate-600">{stat.description}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex flex-wrap justify-between gap-2 text-xs leading-relaxed text-slate-600">
              <p>
                Event status:{' '}
                <span className="font-semibold capitalize text-slate-800">
                  {snapshot.tournament.status.replace(/_/g, ' ')}
                </span>
              </p>
              <p>
                Last scheduled progression check: <Timestamp value={snapshot.lastProgressionAt} />
              </p>
            </div>
          </div>

          <div className="space-y-4 border-y border-slate-200 bg-slate-50/70 p-4 sm:p-5">
            <div role="group" aria-label="Filter diagnostic matches" className="flex flex-wrap gap-2">
              {filters.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={filter === item.key}
                  onClick={() => {
                    setFilter(item.key);
                    setPage(1);
                  }}
                  className={cn(
                    'inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600',
                    filter === item.key
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                  )}
                >
                  {item.label}
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 tabular-nums',
                      filter === item.key ? 'bg-slate-700 text-white' : 'bg-slate-100 text-slate-600'
                    )}
                  >
                    {item.count}
                  </span>
                </button>
              ))}
            </div>
            <div className="max-w-md">
              <label htmlFor={searchId} className="mb-1.5 block text-xs font-medium text-slate-600">
                Find a player or match
              </label>
              <Input
                id={searchId}
                type="search"
                autoComplete="off"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="Player name or match ID"
              />
            </div>
          </div>

          {visibleMatches.length ? (
            <ul className="divide-y divide-slate-200">
              {visibleMatches.map((match) => (
                <MatchRow key={match.id} match={match} readinessTimeoutMs={snapshot.readinessTimeoutMs} />
              ))}
            </ul>
          ) : (
            <div className="px-4 py-8 text-center sm:px-5">
              <p className="text-sm font-semibold text-slate-900">
                {queryText
                  ? 'No matching players or matches'
                  : matches.length === 0
                    ? 'The bracket has no matches yet'
                    : filter === 'attention'
                      ? 'No matches need attention'
                      : filter === 'live'
                        ? 'No live runtimes in this snapshot'
                        : 'No matches are awaiting play'}
              </p>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">
                {queryText
                  ? 'Try another name or clear your search.'
                  : matches.length === 0
                    ? 'Diagnostics will populate when the tournament bracket is created.'
                    : filter === 'attention'
                      ? 'The server reported no match warnings in this snapshot. Select All matches to inspect progress.'
                      : 'Choose another filter to inspect the rest of the bracket.'}
              </p>
              {(queryText || (filter !== 'all' && matches.length > 0)) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="mt-3"
                  onClick={() => {
                    setSearch('');
                    setFilter('all');
                    setPage(1);
                  }}
                >
                  Show all matches
                </Button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600 sm:px-5">
            <p role="status" aria-live="polite">
              {filtered.length
                ? `${pageStart + 1}–${Math.min(pageStart + PAGE_SIZE, filtered.length)} of ${filtered.length} matches`
                : '0 matches'}
            </p>
            {pageCount > 1 && (
              <nav aria-label="Diagnostic match pages" className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={currentPage === 1}
                  onClick={() => setPage(currentPage - 1)}
                >
                  Previous
                </Button>
                <span className="tabular-nums">
                  {currentPage} / {pageCount}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={currentPage === pageCount}
                  onClick={() => setPage(currentPage + 1)}
                >
                  Next
                </Button>
              </nav>
            )}
          </div>

          <footer className="space-y-4 rounded-b-2xl border-t border-slate-200 bg-slate-50 p-4 sm:p-5">
            <details className="text-xs text-slate-600">
              <summary className="w-fit cursor-pointer rounded py-1 font-medium text-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary-600">
                Coordination locks ({activeLocks} active)
              </summary>
              <p className="mt-2 leading-relaxed">
                Short server locks coordinate progression and match creation. Their presence can be normal
                while another operation is running.
              </p>
              {snapshot.locks.length ? (
                <ul className="mt-3 space-y-2">
                  {snapshot.locks.map((lock) => (
                    <li key={lock.key} className="rounded-lg border border-slate-200 bg-white p-3">
                      <p className="break-all font-mono text-slate-800">{lock.key}</p>
                      <p className="mt-1">
                        {lock.active ? 'Active' : 'Expired'} · Expires <Timestamp value={lock.expiresAt} />
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2">No coordination locks were recorded.</p>
              )}
            </details>
            <div className="flex flex-wrap items-start justify-between gap-4 border-t border-slate-200 pt-4">
              <div className="min-w-0 flex-1 basis-64">
                <h3 className="text-sm font-semibold text-slate-900">Progression check</h3>
                <p id={recoveryHintId} className="mt-1 text-sm leading-relaxed text-slate-600">
                  {snapshot.recovery.explanation}
                </p>
                {!canRecover && (
                  <p className="mt-2 text-xs text-slate-600">
                    Only authorized super admins can request this check.
                  </p>
                )}
              </div>
              {canRecover && (
                <Button
                  type="button"
                  size="sm"
                  aria-describedby={recoveryHintId}
                  disabled={busy || recoveryRequested || !snapshot.recovery.allowed || query.isError}
                  onClick={() => void runProgressionCheck()}
                >
                  {recoveryMutation.isPending
                    ? 'Checking progression…'
                    : recoveryRequested
                      ? 'Awaiting confirmation…'
                      : 'Run progression check'}
                </Button>
              )}
            </div>
          </footer>
        </>
      )}
    </section>
  );
}
