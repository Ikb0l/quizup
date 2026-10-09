import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useRBAC } from '../hooks/useRBAC';
import { useCategories } from '../hooks/useCategories';
import type { TournamentStatus } from '../types';
import { getErrorMessage } from '../lib/errors';
import { confirmAction } from '../lib/confirm';
import { toastError, toastSuccess } from '../lib/toast';
import {
  useCancelTournamentMutation,
  useDeleteTournamentMutation,
  useStartTournamentMutation,
  useTournamentsQuery,
} from '../domains/tournaments/api';
import type { TournamentSummary } from '../domains/tournaments/contracts';
import Modal from '../components/Modal';
import SavedViewsToolbar from '../components/SavedViewsToolbar';
import { Button, Input, Select } from '../components/ui';

type Tournament = TournamentSummary & { status: TournamentStatus };

export default function TournamentsPage() {
  const { canPerform } = useRBAC();
  const [searchParams, setSearchParams] = useSearchParams();
  const { categories } = useCategories();
  const statusFilter = searchParams.get('status') || '';
  const categoryFilter = searchParams.get('category') || '';
  const search = searchParams.get('search') || '';
  const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1);
  const [deleteConfirm, setDeleteConfirm] = useState<{ tournament: Tournament; confirmName: string } | null>(null);
  const tournamentsQuery = useTournamentsQuery({
    archivedOnly: searchParams.get('archive') === 'archived',
    status: statusFilter || undefined,
    category: categoryFilter || undefined,
    search: search || undefined,
    limit: 25, offset: (page - 1) * 25,
  });
  const startTournamentMutation = useStartTournamentMutation();
  const startRequested = useRef(false);
  const cancelTournamentMutation = useCancelTournamentMutation();
  const deleteTournamentMutation = useDeleteTournamentMutation();

  const tournaments = (tournamentsQuery.data?.tournaments || []) as Tournament[];
  const isLoading = tournamentsQuery.isLoading;
  const error = tournamentsQuery.error?.message || null;

  const updateParams = (updates: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams);
    if (!('page' in updates)) next.delete('page');
    Object.entries(updates).forEach(([key, value]) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
    setSearchParams(next);
  };

  async function handleStartTournament(tournamentId: string) {
    if (startRequested.current) return;
    startRequested.current = true;
    try {
      if (!(await confirmAction({
        title: 'Start tournament now?',
        message: 'This closes registration, generates the bracket and begins the first round immediately, ahead of the scheduled start if necessary.',
        confirmLabel: 'Start now',
      }))) return;
      const result = await startTournamentMutation.mutateAsync(tournamentId);
      toastSuccess(result.alreadyStarted ? 'Tournament is already running. Status refreshed.' : 'Tournament started');
    } catch (error: unknown) {
      console.error('Error starting tournament:', error);
      toastError('Could not confirm tournament start: ' + getErrorMessage(error));
    } finally {
      startRequested.current = false;
    }
  }

  async function handleCancelTournament(tournamentId: string) {
    if (!(await confirmAction({
      title: 'Cancel tournament?',
      message: 'This action cannot be undone.',
      confirmLabel: 'Cancel tournament',
      tone: 'danger',
    }))) return;
    try {
      await cancelTournamentMutation.mutateAsync(tournamentId);
      toastSuccess('Tournament cancelled');
    } catch (error) {
      console.error('Error cancelling tournament:', error);
      toastError('Failed to cancel tournament: ' + getErrorMessage(error));
    }
  }

  async function handleDeleteTournament() {
    if (!deleteConfirm) return;
    if (deleteConfirm.confirmName !== deleteConfirm.tournament.name) {
      toastError('Tournament name does not match');
      return;
    }

    try {
      await deleteTournamentMutation.mutateAsync(deleteConfirm.tournament.id);
      setDeleteConfirm(null);
      toastSuccess('Tournament deleted');
    } catch (error) {
      console.error('Error deleting tournament:', error);
      toastError('Failed to delete tournament: ' + getErrorMessage(error));
    }
  }

  const statusColors: { [key: string]: string } = {
    upcoming: 'bg-blue-100 text-blue-800',
    registration: 'bg-green-100 text-green-800',
    in_progress: 'bg-yellow-100 text-yellow-800',
    paused: 'bg-orange-100 text-orange-800',
    completed: 'bg-gray-100 text-gray-800',
    cancelled: 'bg-red-100 text-red-800',
  };

  return (
    <div className="page-shell">
      <div className="flex flex-wrap justify-between items-center gap-4 mb-6 admin-page-header">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Tournaments</h1>
          <p className="mt-1 text-sm text-slate-600">Status updates automatically. Tournaments start on schedule, or you can start them early.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => void tournamentsQuery.refetch()} disabled={tournamentsQuery.isFetching}>
            {tournamentsQuery.isFetching ? 'Refreshing…' : 'Refresh'}
          </Button>
          <Link className="btn btn-primary" to="/tournaments/new">Create tournament</Link>
        </div>
      </div>

      <div className="admin-filter-row">
        <Select aria-label="Tournament archive" value={searchParams.get('archive') || 'current'} onChange={e => updateParams({archive:e.target.value==='archived'?'archived':undefined})}><option value="current">Current list</option><option value="archived">Archived events</option></Select>
        <Input
          aria-label="Search tournaments" value={search}
          onChange={(event) => updateParams({ search: event.target.value || undefined })}
          placeholder="Search tournaments by name or description..."
          className="min-w-0"
        />
        <Select
          aria-label="Tournament status" value={statusFilter}
          onChange={(event) => updateParams({ status: event.target.value || undefined })}
        >
          <option value="">All Statuses</option>
          <option value="upcoming">Upcoming</option>
          <option value="registration">Registration Open</option>
          <option value="in_progress">In Progress</option>
          <option value="paused">Paused</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </Select>
        <Select
          aria-label="Tournament topic" value={categoryFilter}
          onChange={(event) => updateParams({ category: event.target.value || undefined })}
        >
          <option value="">All Categories</option>
          {categories.map((category) => (
            <option key={category.id} value={category.categoryKey}>
              {category.name}
            </option>
          ))}
        </Select>
      </div>

      <SavedViewsToolbar
        storageKey="tournaments"
        searchParams={searchParams}
        onApply={(next) => setSearchParams(next)}
      />

      {/* Error */}
      {error && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between">
          <p className="text-sm text-red-700">{error}</p>
          <button
            onClick={() => void tournamentsQuery.refetch()}
            className="text-sm text-red-600 hover:text-red-800 underline"
          >
            Refresh
          </button>
        </div>
      )}

      {/* Tournaments Table */}
      {isLoading ? (
        <div className="flex justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
        </div>
      ) : tournaments.length === 0 ? (
        <div className="text-center py-12 text-slate-500">
          No tournaments found
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow overflow-hidden admin-table-scroll">
          <table className="min-w-full divide-y divide-slate-200">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase">Name</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase">Format</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase">Size</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase">MMR Range</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase">Status</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase">Participants</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase">Start Time</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-slate-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {tournaments.map((tournament) => (
                <tr key={tournament.id} className="hover:bg-slate-50">
                  <td className="px-6 py-4">
                    <Link to={`/tournaments/${tournament.id}`} className="text-primary-600 hover:text-primary-800 font-medium">
                      {tournament.name}
                    </Link>
                  </td>
                  <td className="px-6 py-4 text-sm text-slate-600 capitalize">
                    {tournament.format.replace(/_/g, ' ')}
                  </td>
                  <td className="px-6 py-4 text-sm text-slate-600">
                    {tournament.bracketSize}
                  </td>
                  <td className="px-6 py-4 text-sm text-slate-600">
                    {tournament.minMmr} - {tournament.maxMmr}
                  </td>
                  <td className="px-6 py-4">
                    <span className={`px-2 py-1 text-xs rounded-full ${statusColors[tournament.status] || 'bg-slate-100'}`}>
                      {tournament.status.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-sm text-slate-600">
                    {tournament.participantCount} / {tournament.bracketSize}
                  </td>
                  <td className="px-6 py-4 text-sm text-slate-600">
                    {tournament.tournamentStart ? new Date(tournament.tournamentStart).toLocaleString() : 'TBD'}
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex gap-2">
                      <Link
                        to={`/tournaments/${tournament.id}`}
                        className="text-slate-600 hover:text-slate-900"
                      >
                        View
                      </Link>
                      {['upcoming', 'registration'].includes(tournament.status) && canPerform('start_tournament') && (
                        <button
                          onClick={() => handleStartTournament(tournament.id)}
                          disabled={startTournamentMutation.isPending}
                          className="text-green-700 hover:text-green-800 disabled:opacity-50 disabled:cursor-wait whitespace-nowrap"
                        >
                          {startTournamentMutation.isPending && startTournamentMutation.variables === tournament.id ? 'Starting…' : 'Start now'}
                        </button>
                      )}
                      {(tournament.status === 'upcoming' || tournament.status === 'registration') && !tournament.operationsEnabled && canPerform('cancel_tournament') && (
                        <button
                          onClick={() => handleCancelTournament(tournament.id)}
                          disabled={startTournamentMutation.isPending && startTournamentMutation.variables === tournament.id}
                          className="text-red-600 hover:text-red-800 disabled:opacity-50 disabled:cursor-wait"
                        >
                          Cancel
                        </button>
                      )}
                      {tournament.canDelete && canPerform('delete_tournament') && (
                        <button
                          onClick={() => setDeleteConfirm({ tournament, confirmName: '' })}
                          disabled={startTournamentMutation.isPending && startTournamentMutation.variables === tournament.id}
                          className="text-red-600 hover:text-red-800 disabled:opacity-50 disabled:cursor-wait"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="workspace-actions"><Button variant="secondary" disabled={page===1||tournamentsQuery.isFetching} onClick={()=>updateParams({page:String(page-1)})}>Previous</Button><span className="text-sm">Page {page}</span><Button variant="secondary" disabled={!tournamentsQuery.data?.hasMore||tournamentsQuery.isFetching} onClick={()=>updateParams({page:String(page+1)})}>Next</Button></div>

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <Modal open onClose={() => setDeleteConfirm(null)} ariaLabel="Delete tournament">
          <div className="bg-white rounded-lg p-6 w-full max-w-md">
            <h2 className="text-xl font-bold text-red-600 mb-4">Delete Tournament</h2>
            <p className="text-slate-600 mb-4">
              This permanently deletes an unplayed tournament and its registration data. Played matches and reward history are preserved; deletion will be refused if the tournament has gained history since this page loaded.
            </p>
            <p className="text-sm text-slate-700 mb-2">
              To confirm, type the tournament name: <strong>{deleteConfirm.tournament.name}</strong>
            </p>
            <input
              type="text"
              value={deleteConfirm.confirmName}
              onChange={(e) => setDeleteConfirm({ ...deleteConfirm, confirmName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-red-500 mb-4"
              placeholder="Type tournament name to confirm"
            />
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteConfirm(null)}
                className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteTournament}
                disabled={deleteTournamentMutation.isPending || deleteConfirm.confirmName !== deleteConfirm.tournament.name}
                className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {deleteTournamentMutation.isPending ? 'Deleting...' : 'Delete Tournament'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
