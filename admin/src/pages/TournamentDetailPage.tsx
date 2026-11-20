import TournamentInvitationRoster from '../components/tournaments/TournamentInvitationRoster';
import '../components/tournaments/tournaments.css';
import TournamentOperations from '../components/tournaments/TournamentOperations';
import TournamentQualification from '../components/tournaments/TournamentQualification';
import adminNakama from '../lib/nakama';
import { TournamentSetup } from './TournamentSetupPage';
import { useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useRBAC } from '../hooks/useRBAC';
import { getErrorMessage } from '../lib/errors';
import { confirmAction } from '../lib/confirm';
import { toastError, toastSuccess } from '../lib/toast';
import {
  useCancelTournamentMutation,
  useDisqualifyTournamentParticipantMutation,
  useForfeitTournamentParticipantMutation,
  usePauseTournamentMutation,
  useRepairTournamentBestOfMutation,
  useReportTournamentMatchResultMutation,
  useResumeTournamentMutation,
  useShuffleTournamentSeedsMutation,
  useStartTournamentMutation,
  useTournamentDetailQuery,
  useUpdateTournamentParticipantSeedMutation,
} from '../domains/tournaments/api';
import type {
  TournamentMatch,
  TournamentParticipant as Participant,
} from '../domains/tournaments/contracts';
import Modal from '../components/Modal';
import TournamentDiagnostics from '../components/tournaments/TournamentDiagnostics';
import { Input, Select } from '../components/ui';

interface RewardEntry {
  mmr_bonus?: number;
  competition_points?: number;
  coins?: number;
  badge?: string;
}

const statusColors: Record<string, string> = {
  upcoming: 'bg-slate-100 text-slate-700',
  registration: 'bg-green-100 text-green-800',
  in_progress: 'bg-emerald-50 text-emerald-800',
  paused: 'bg-orange-100 text-orange-800',
  completed: 'bg-gray-100 text-gray-800',
  cancelled: 'bg-red-100 text-red-800',
};

export default function TournamentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { canPerform } = useRBAC();
  const tournamentQuery = useTournamentDetailQuery(id);
  const startTournamentMutation = useStartTournamentMutation();
  const startRequested = useRef(false);
  const cancelTournamentMutation = useCancelTournamentMutation();
  const pauseTournamentMutation = usePauseTournamentMutation();
  const resumeTournamentMutation = useResumeTournamentMutation();
  const shuffleTournamentSeedsMutation = useShuffleTournamentSeedsMutation();
  const repairTournamentBestOfMutation = useRepairTournamentBestOfMutation();
  const disqualifyParticipantMutation = useDisqualifyTournamentParticipantMutation();
  const forfeitParticipantMutation = useForfeitTournamentParticipantMutation();
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [reportMatch, setReportMatch] = useState<TournamentMatch | null>(null);
  const [seedEditParticipant, setSeedEditParticipant] = useState<Participant | null>(null);
  const [participantAction, setParticipantAction] = useState<{ participant: Participant; action: 'disqualify' | 'forfeit' } | null>(null);
  const [participantSearch, setParticipantSearch] = useState('');
  const [participantStatusFilter, setParticipantStatusFilter] = useState('all');
  const [matchStatusFilter, setMatchStatusFilter] = useState('all');
  const data = tournamentQuery.data || null;
  const isLoading = tournamentQuery.isLoading;
  const error = tournamentQuery.error ? getErrorMessage(tournamentQuery.error, "Couldn’t load the tournament. Refresh to try again.") : null;

  async function handleStartTournament() {
    if (!id || startRequested.current) return;
    if (!canPerform('start_tournament')) {
      toastError('Only super admins can start tournaments.');
      return;
    }
    startRequested.current = true;
    try {
      if (!(await confirmAction({
        title: 'Start tournament now?',
        message: data?.tournament.qualificationRules?.source === 'season_final' ? 'Start the published season bracket. Its scheduled start must have arrived and the confirmed roster must meet the minimum.' : 'This closes registration, generates the bracket and begins the first round immediately, ahead of the scheduled start if necessary.',
        confirmLabel: 'Start now',
      }))) return;
      setActionLoading('start');
      const result = await startTournamentMutation.mutateAsync(id);
      toastSuccess(result.alreadyStarted ? 'Tournament is already running. Status refreshed.' : 'Tournament started.');
    } catch (err: unknown) {
      console.error('Error starting tournament:', err);
      toastError(getErrorMessage(err, "Couldn’t confirm tournament start."));
    } finally {
      startRequested.current = false;
      setActionLoading(null);
    }
  }

  async function handleCancelTournament() {
    if (!id) return;
    if (!canPerform('cancel_tournament')) {
      toastError('Only super admins can cancel tournaments.');
      return;
    }
    if (!(await confirmAction({
      title: 'Cancel tournament?',
      message: 'This action cannot be undone.',
      confirmLabel: 'Cancel tournament',
      tone: 'danger',
    }))) return;
    setActionLoading('cancel');
    try {
      await cancelTournamentMutation.mutateAsync(id);
      await tournamentQuery.refetch();
      toastSuccess('Tournament cancelled.');
    } catch (err) {
      console.error('Error cancelling tournament:', err);
      toastError(getErrorMessage(err, "Couldn’t cancel the tournament."));
    } finally {
      setActionLoading(null);
    }
  }

  async function handlePauseTournament() {
    if (!id) return;
    if (!canPerform('pause_tournament')) {
      toastError('Only super admins can pause tournaments.');
      return;
    }
    if (!(await confirmAction({
      title: 'Pause tournament?',
      message: 'Matches in progress will continue, but new matches cannot start.',
      confirmLabel: 'Pause',
    }))) return;
    setActionLoading('pause');
    try {
      await pauseTournamentMutation.mutateAsync(id);
      await tournamentQuery.refetch();
      toastSuccess('Tournament paused.');
    } catch (err) {
      console.error('Error pausing tournament:', err);
      toastError(getErrorMessage(err, "Couldn’t pause the tournament."));
    } finally {
      setActionLoading(null);
    }
  }

  async function handleResumeTournament() {
    if (!id) return;
    if (!canPerform('resume_tournament')) {
      toastError('Only super admins can resume tournaments.');
      return;
    }
    if (!(await confirmAction({
      title: 'Resume tournament?',
      message: 'Do you want to resume this tournament?',
      confirmLabel: 'Resume',
    }))) return;
    setActionLoading('resume');
    try {
      await resumeTournamentMutation.mutateAsync(id);
      await tournamentQuery.refetch();
      toastSuccess('Tournament resumed.');
    } catch (err) {
      console.error('Error resuming tournament:', err);
      toastError(getErrorMessage(err, "Couldn’t resume the tournament."));
    } finally {
      setActionLoading(null);
    }
  }

  async function handleShuffleSeeds() {
    if (!id) return;
    if (!canPerform('shuffle_tournament_seeds')) {
      toastError('Only super admins can shuffle seeds.');
      return;
    }
    if (!(await confirmAction({
      title: 'Shuffle seeds?',
      message: 'This only works before the tournament starts.',
      confirmLabel: 'Shuffle',
      tone: 'danger',
    }))) return;
    setActionLoading('shuffle');
    try {
      await shuffleTournamentSeedsMutation.mutateAsync(id);
      await tournamentQuery.refetch();
      toastSuccess('Seeds shuffled.');
    } catch (err) {
      console.error('Error shuffling seeds:', err);
      toastError(getErrorMessage(err, "Couldn’t shuffle seeds."));
    } finally {
      setActionLoading(null);
    }
  }

  async function handleRepairBestOf() {
    if (!id) return;
    if (!canPerform('repair_tournament_best_of')) {
      toastError('Only super admins can repair tournament best-of settings.');
      return;
    }
    if (!(await confirmAction({
      title: 'Repair best-of values?',
      message: 'This will re-sync pending and ready matches with the tournament best-of configuration.',
      confirmLabel: 'Repair',
    }))) return;
    setActionLoading('repair_best_of');
    try {
      const response = await repairTournamentBestOfMutation.mutateAsync(id);
      await tournamentQuery.refetch();
      const updated = Number(response?.bestOfResync?.updated || 0);
      const skipped = Number(response?.bestOfResync?.skipped || 0);
      toastSuccess(`Best-of repaired (${updated} updated, ${skipped} skipped).`);
    } catch (err) {
      console.error('Error repairing tournament best-of:', err);
      toastError(getErrorMessage(err, "Couldn’t repair best-of."));
    } finally {
      setActionLoading(null);
    }
  }

  async function handleDisqualifyParticipant() {
    if (!id || !participantAction || participantAction.action !== 'disqualify') return;
    setActionLoading('disqualify');
    try {
      await disqualifyParticipantMutation.mutateAsync({
        tournamentId: id,
        participantId: participantAction.participant.id,
      });
      setParticipantAction(null);
      await tournamentQuery.refetch();
      toastSuccess('Participant disqualified.');
    } catch (err) {
      console.error('Error disqualifying participant:', err);
      toastError(getErrorMessage(err, "Couldn’t disqualify the participant."));
    } finally {
      setActionLoading(null);
    }
  }

  async function handleForfeitParticipant() {
    if (!id || !participantAction || participantAction.action !== 'forfeit') return;
    setActionLoading('forfeit');
    try {
      await forfeitParticipantMutation.mutateAsync({
        tournamentId: id,
        participantId: participantAction.participant.id,
      });
      setParticipantAction(null);
      await tournamentQuery.refetch();
      toastSuccess('Participant forfeited.');
    } catch (err) {
      console.error('Error forfeiting participant:', err);
      toastError(getErrorMessage(err, "Couldn’t forfeit the participant."));
    } finally {
      setActionLoading(null);
    }
  }

  // Get participant name by ID
  function getParticipantName(participantId: string | null | undefined): string {
    if (!participantId || !data) return 'TBD';
    const participant = data.participants.find(p => p.id === participantId);
    return participant?.displayName || 'Unknown';
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-6">
        <div className="text-center py-12">
          <p className="text-red-500 mb-4">{error || 'Tournament not found'}</p>
          <button onClick={() => void tournamentQuery.refetch()} disabled={tournamentQuery.isFetching} className="block mx-auto mb-4 text-primary-600 underline disabled:opacity-50">
            {tournamentQuery.isFetching ? 'Refreshing…' : 'Try again'}
          </button>
          <Link to="/tournaments" className="text-primary-600 hover:text-primary-700">
            Back to Tournaments
          </Link>
        </div>
      </div>
    );
  }

  const { tournament, participants, matches } = data;
  const seasonFinal = tournament.qualificationRules?.source === 'season_final';
  const canEditTournament = !seasonFinal && ['upcoming', 'registration', 'paused'].includes(tournament.status);
  const canShuffleSeeds =
    ['upcoming', 'registration'].includes(tournament.status) &&
    tournament.seedingMode === 'random_opening_round' &&
    matches.length === 0;
  const participantSearchLower = participantSearch.trim().toLowerCase();
  const filteredParticipants = participants.filter((participant) => {
    if (participantStatusFilter !== 'all' && participant.status !== participantStatusFilter) {
      return false;
    }
    if (!participantSearchLower) {
      return true;
    }
    return [
      participant.displayName,
      participant.userId || '',
      participant.id,
    ].join(' ').toLowerCase().includes(participantSearchLower);
  });
  const filteredMatches = matches.filter((match) => matchStatusFilter === 'all' || match.status === matchStatusFilter);

  const matchesByBracket = filteredMatches.reduce((acc, match) => {
    const bracketType = match.bracketType || 'winners';
    const round = match.roundNumber;
    if (!acc[bracketType]) acc[bracketType] = {};
    if (!acc[bracketType][round]) acc[bracketType][round] = [];
    acc[bracketType][round].push(match);
    return acc;
  }, {} as Record<string, Record<number, TournamentMatch[]>>);

  const seedingMode = tournament.seedingMode || 'mmr';
  const hasOpeningRound = seedingMode === 'random_opening_round';
  const winnersRounds = matchesByBracket.winners || {};
  const openingMatches = hasOpeningRound ? (winnersRounds[1] || []) : [];
  const upperRoundsMap = { ...winnersRounds };
  if (hasOpeningRound && upperRoundsMap[1]) {
    delete upperRoundsMap[1];
  }

  const bracketSections = [
    ...(hasOpeningRound && openingMatches.length > 0
      ? [{ key: 'opening', label: 'Opening Round', rounds: { 1: openingMatches }, isGrandFinal: false }]
      : []),
    ...(Object.keys(upperRoundsMap).length > 0
      ? [{ key: 'winners', label: hasOpeningRound ? 'Upper Bracket' : 'Winners Bracket', rounds: upperRoundsMap, isGrandFinal: false }]
      : []),
    ...(tournament.format === 'double_elimination' && matchesByBracket.losers
      ? [{ key: 'losers', label: 'Lower Bracket', rounds: matchesByBracket.losers, isGrandFinal: false }]
      : []),
    ...(matchesByBracket.grand_final
      ? [{ key: 'grand_final', label: 'Grand Final', rounds: matchesByBracket.grand_final, isGrandFinal: true }]
      : []),
  ];

  return (
    <div className="page-shell tournament-detail">
      {error && (
        <p data-feedback="notice" role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Could not refresh tournament status: {error}. Showing the last received data. Use Refresh to try again.
        </p>
      )}
      {/* Header */}
      <div className="flex flex-wrap items-center gap-4 admin-detail-header tournament-detail-heading">
        <Link to="/tournaments" aria-label="Back to tournaments" className="shrink-0 text-slate-600 hover:text-slate-800">
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
          </svg>
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="break-words text-2xl font-bold text-slate-900 [overflow-wrap:anywhere]">{tournament.name}</h1>
            <span className={`px-2 py-1 text-xs rounded-full ${statusColors[tournament.status] || 'bg-slate-100'}`}>
              {tournament.status.replace(/_/g, ' ')}
            </span>
          </div>
          {tournament.description && (
            <p className="text-slate-600 mt-1">{tournament.description}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => void tournamentQuery.refetch()}
            disabled={tournamentQuery.isFetching}
            className="btn btn-secondary"
          >
            {tournamentQuery.isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
          <button
            onClick={() => setShowEditModal(true)}
            disabled={!canEditTournament || actionLoading !== null}
            title={!canEditTournament ? (seasonFinal ? 'Rules are fixed by the published season final' : 'Cannot edit tournaments that are in progress or completed') : 'Edit tournament details'}
            className="btn btn-secondary"
          >
            Edit
          </button>
          {canShuffleSeeds && canPerform('shuffle_tournament_seeds') && (
            <button
              onClick={handleShuffleSeeds}
              disabled={actionLoading !== null}
              className="btn btn-secondary"
            >
              {actionLoading === 'shuffle' ? 'Shuffling...' : 'Shuffle Seeds'}
            </button>
          )}
          {!tournament.operationsEnabled && matches.length > 0 && canPerform('repair_tournament_best_of') && (
            <button
              onClick={handleRepairBestOf}
              disabled={actionLoading !== null}
              className="btn btn-secondary"
            >
              {actionLoading === 'repair_best_of' ? 'Repairing...' : 'Repair Best-of'}
            </button>
          )}
          {['upcoming', 'registration'].includes(tournament.status) && canPerform('start_tournament') && (
            <button
              onClick={handleStartTournament}
              disabled={actionLoading !== null}
              className="btn btn-primary"
            >
              {actionLoading === 'start' ? 'Starting...' : 'Start now'}
            </button>
          )}
          {!tournament.operationsEnabled && ['upcoming', 'registration'].includes(tournament.status) && canPerform('cancel_tournament') && (
            <button
              onClick={handleCancelTournament}
              disabled={actionLoading !== null}
              className="btn btn-danger"
            >
              {actionLoading === 'cancel' ? 'Cancelling...' : 'Cancel Tournament'}
            </button>
          )}
          {!tournament.operationsEnabled && tournament.status === 'in_progress' && canPerform('pause_tournament') && (
            <button
              onClick={handlePauseTournament}
              disabled={actionLoading !== null}
              className="btn btn-secondary"
            >
              {actionLoading === 'pause' ? 'Pausing...' : 'Pause Tournament'}
            </button>
          )}
          {!tournament.operationsEnabled && tournament.status === 'paused' && canPerform('resume_tournament') && (
            <button
              onClick={handleResumeTournament}
              disabled={actionLoading !== null}
              className="btn btn-primary"
            >
              {actionLoading === 'resume' ? 'Resuming...' : 'Resume Tournament'}
            </button>
          )}
        </div>
      </div>

      {seasonFinal && <div className="border-y border-slate-200 py-4 text-sm"><strong>Season championship</strong><p className="mt-1 text-slate-600">The roster and rules come from the published season final. Start is available after its scheduled time. Use this page for match operations and disqualifications.</p><Link className="inline-block mt-2 text-primary-700 underline underline-offset-4" to={`/seasons?season=${encodeURIComponent(String(tournament.qualificationRules?.seasonId || ''))}&tab=championship`}>Open the season final →</Link></div>}

      {['upcoming', 'registration'].includes(tournament.status) && (
        <p className="text-sm text-slate-600">This tournament starts automatically at the scheduled time. Start now closes registration and generates the bracket; published playing windows still apply.</p>
      )}

      <nav className="tournament-section-nav" aria-label="Tournament workspace"><a href="#tournament-operations">Operations</a><a href="#tournament-bracket">Bracket</a><a href="#tournament-participants">Participants</a><a href="#tournament-schedule">Schedule</a></nav>
      {/* Competition summary */}
      <div className="tournament-detail-metrics">
        <div className="tournament-detail-metric">
          <p className="text-sm text-slate-500">Format</p>
          <p className="text-lg font-medium capitalize">{tournament.format.replace(/_/g, ' ')}</p>
        </div>
        <div className="tournament-detail-metric">
          <p className="text-sm text-slate-500">Participants</p>
          <p className="text-lg font-medium">{participants.length} / {tournament.bracketSize}</p>
        </div>
        <div className="tournament-detail-metric">
          <p className="text-sm text-slate-500">MMR Range</p>
          <p className="text-lg font-medium">{tournament.minMmr} - {tournament.maxMmr}</p>
        </div>
        <div className="tournament-detail-metric">
          <p className="text-sm text-slate-500">Questions per Match</p>
          <p className="text-lg font-medium">{tournament.questionCount}</p>
        </div>
      </div>

      {tournament.eligibilityMode==='top_n' && <TournamentQualification tournamentId={tournament.id} canManage={canPerform('start_tournament')}/>}
      {(tournament.eligibilityMode==='selected' || tournament.eligibilityMode==='mixed') && <TournamentInvitationRoster key={`invitations:${tournament.id}`} tournamentId={tournament.id} canManage={canPerform('disqualify_participant')}/>}
      <TournamentOperations key={`operations:${tournament.id}`} detail={data} />
      <TournamentDiagnostics
        key={`diagnostics:${tournament.id}`}
        tournamentId={tournament.id}
        busy={actionLoading !== null || showEditModal || reportMatch !== null || seedEditParticipant !== null || participantAction !== null}
        onBusyChange={(busy) => setActionLoading((current) => busy ? 'progression_check' : current === 'progression_check' ? null : current)}
      />

      <div className="tournament-detail-section">
        <h3 className="font-medium text-slate-900">Progression achievements</h3>
        <p className="mt-1 text-sm">{tournament.progressionEligible ? 'Eligible event' : 'Ordinary game XP only'}</p>
        <p className="mt-1 text-xs text-slate-500">Eligibility is frozen before registration opens. Tournament achievements require eight real checked-in participants; champion rewards require two played human games and no bot influence.</p>
      </div>
      {/* Schedule Info */}
      <div id="tournament-schedule" className="tournament-detail-section">
        <h3 className="font-medium text-slate-900 mb-3">Schedule</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
          <div>
            <p className="text-slate-500">Registration Opens</p>
            <p className="font-medium">{new Date(tournament.registrationStart).toLocaleString()}</p>
          </div>
          <div>
            <p className="text-slate-500">Registration Closes</p>
            <p className="font-medium">{new Date(tournament.registrationEnd).toLocaleString()}</p>
          </div>
          <div>
            <p className="text-slate-500">Tournament Starts</p>
            <p className="font-medium">{new Date(tournament.tournamentStart).toLocaleString()}</p>
          </div>
        </div>
      </div>

      {/* Participants Table */}
      <div id="tournament-participants" className="tournament-detail-section">
        <div className="tournament-section-heading">
          <h2 className="text-lg font-semibold">
            Participants ({filteredParticipants.length}{filteredParticipants.length !== participants.length ? ` / ${participants.length}` : ''})
          </h2>
          <div className="flex flex-wrap gap-3">
            <Input
              value={participantSearch}
              onChange={(event) => setParticipantSearch(event.target.value)}
              placeholder="Search participant..."
              className="min-w-[220px]"
            />
            <Select
              value={participantStatusFilter}
              onChange={(event) => setParticipantStatusFilter(event.target.value)}
            >
              <option value="all">Any Status</option>
              <option value="active">Active</option>
              <option value="eliminated">Eliminated</option>
              <option value="forfeited">Forfeited</option>
              <option value="disqualified">Disqualified</option>
            </Select>
          </div>
        </div>
        {filteredParticipants.length === 0 ? (
          <p className="p-4 text-slate-500">No participants registered yet</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Seed</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Player</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">MMR at Reg.</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Record</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Score</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Status</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Placement</th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-500 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredParticipants.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 text-sm">{p.seedNumber || '-'}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        {p.userId && !p.isBot ? (
                          <Link to={`/users/${p.userId}`} className="text-primary-600 hover:underline text-sm font-medium">
                            {p.displayName}
                          </Link>
                        ) : (
                          <span className="text-sm font-medium text-slate-800">{p.displayName}</span>
                        )}
                        {p.isBot && (
                          <span className="px-2 py-0.5 text-[10px] rounded-full bg-indigo-100 text-indigo-700 font-semibold">
                            BOT
                          </span>
                        )}
                        {p.botInfluenced && !p.isBot && (
                          <span className="px-2 py-0.5 text-[10px] rounded-full bg-amber-100 text-amber-700 font-semibold">
                            BOT INFLUENCED
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm">{p.mmrAtRegistration}</td>
                    <td className="px-4 py-3 text-sm">
                      {p.matchesPlayed > 0 ? `${p.matchesWon}W / ${p.matchesPlayed - p.matchesWon}L` : '-'}
                    </td>
                    <td className="px-4 py-3 text-sm">{p.totalScore}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-1 text-xs rounded-full ${
                        p.status === 'active' ? 'bg-green-100 text-green-800' :
                        p.status === 'eliminated' ? 'bg-red-100 text-red-800' :
                        p.status === 'disqualified' ? 'bg-purple-100 text-purple-800' :
                        p.status === 'forfeited' ? 'bg-orange-100 text-orange-800' :
                        'bg-slate-100 text-slate-800'
                      }`}>
                        {p.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium">
                      {p.finalPlacement ? `#${p.finalPlacement}` : '-'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2">
                        {/* Edit Seed - only before tournament starts */}
                        {!seasonFinal && ['upcoming', 'registration'].includes(tournament.status) && canPerform('update_participant_seed') && (
                          <button
                            onClick={() => setSeedEditParticipant(p)}
                            disabled={actionLoading !== null}
                            className="text-xs text-blue-600 hover:text-blue-800"
                          >
                            Edit Seed
                          </button>
                        )}
                        {/* Linked finals also support resolving an ineligible entrant before start. */}
                        {!tournament.operationsEnabled && (['in_progress', 'paused'].includes(tournament.status) || seasonFinal && ['upcoming', 'registration'].includes(tournament.status)) &&
                         !p.isBot &&
                         !['eliminated', 'disqualified', 'forfeited'].includes(p.status) &&
                         canPerform('disqualify_participant') && (
                          <button
                            onClick={() => setParticipantAction({ participant: p, action: 'disqualify' })}
                            disabled={actionLoading !== null}
                            className="text-xs text-purple-600 hover:text-purple-800"
                          >
                            Disqualify
                          </button>
                        )}
                        {/* Forfeit - only during tournament */}
                        {!tournament.operationsEnabled && ['in_progress', 'paused'].includes(tournament.status) &&
                         !p.isBot &&
                         !['eliminated', 'disqualified', 'forfeited'].includes(p.status) &&
                         canPerform('forfeit_participant') && (
                          <button
                            onClick={() => setParticipantAction({ participant: p, action: 'forfeit' })}
                            disabled={actionLoading !== null}
                            className="text-xs text-orange-600 hover:text-orange-800"
                          >
                            Forfeit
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
      </div>

      {/* Bracket / Matches */}
      <div id="tournament-bracket" className="tournament-detail-section">
        <div className="tournament-section-heading">
          <h2 className="text-lg font-semibold">
            Bracket {tournament.currentRound > 0 && `(Round ${tournament.currentRound})`}
          </h2>
          <Select
            value={matchStatusFilter}
            onChange={(event) => setMatchStatusFilter(event.target.value)}
            className="min-w-[180px]"
          >
            <option value="all">All Match Statuses</option>
            <option value="ready">Ready</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="forfeit">Forfeit</option>
            <option value="bye">Bye</option>
          </Select>
        </div>
        {matches.length === 0 ? (
          <p className="p-4 text-slate-500">Bracket will be generated when the tournament starts</p>
        ) : filteredMatches.length === 0 ? (
          <p className="p-4 text-slate-500">No matches match the current filter.</p>
        ) : (
          <div className="tournament-brackets">
            {bracketSections.map((section) => {
              const roundsMap = section.rounds;
              const rounds = Object.keys(roundsMap).map(Number).sort((a, b) => a - b);
              const isGrandFinal = section.isGrandFinal;
              const matchesForBracket = isGrandFinal
                ? rounds.flatMap((round) => roundsMap[round] || [])
                : [];

              return (
                <div key={section.key}>
                  <h3 className="font-medium text-slate-700 mb-3">
                    {section.label}
                  </h3>
                  <div className="tournament-bracket-rounds">{(isGrandFinal ? [0] : rounds).map((round) => (
                    <div key={round} className="tournament-bracket-round">
                      {!isGrandFinal && section.key !== 'opening' && (
                        <h4 className="text-sm text-slate-500 mb-3">
                          Round {round}
                          {section.key === 'winners' && tournament.totalRounds && ` of ${tournament.totalRounds}`}
                        </h4>
                      )}
                      <div className="tournament-round-matches">
                        {(isGrandFinal ? matchesForBracket : roundsMap[round]).map((match) => {
                          const bestOf = match.bestOf || 1;
                          const seriesLabel = bestOf > 1
                            ? `Bo${bestOf} • ${match.seriesWinsPlayer1 || 0}-${match.seriesWinsPlayer2 || 0}`
                            : null;
                          return (
                            <div
                              key={match.id}
                              className={`tournament-match border rounded-lg p-3 ${
                                match.status === 'completed' ? 'bg-slate-50' :
                                match.status === 'in_progress' ? 'bg-yellow-50 border-yellow-200' :
                                match.status === 'ready' ? 'bg-teal-50 border-teal-200' :
                                match.status === 'forfeit' ? 'bg-orange-50 border-orange-200' :
                                'bg-white'
                              }`}
                            >
                              <div className="flex justify-between items-center mb-2">
                                <span className="text-xs text-slate-500">
                                  {isGrandFinal
                                    ? (match.matchNumber === 2 ? 'Grand Final Reset' : 'Grand Final')
                                    : `Match #${match.matchNumber}`}
                                </span>
                                <span className={`px-2 py-0.5 text-xs rounded-full ${
                                  match.status === 'completed' ? 'bg-green-100 text-green-800' :
                                  match.status === 'in_progress' ? 'bg-yellow-100 text-yellow-800' :
                                  match.status === 'ready' ? 'bg-teal-100 text-teal-800' :
                                  match.status === 'bye' ? 'bg-slate-200 text-slate-800' :
                                  match.status === 'forfeit' ? 'bg-orange-100 text-orange-800' :
                                  'bg-slate-100 text-slate-800'
                                }`}>
                                  {match.status}
                                </span>
                              </div>
                              {seriesLabel && (
                                <div className="text-xs text-slate-500 mb-2">{seriesLabel}</div>
                              )}
                              <div className="space-y-1">
                                <div className={`flex justify-between items-center p-2 rounded ${
                                  match.winnerId === match.player1Id ? 'bg-green-100' : ''
                                }`}>
                                  <span className="text-sm font-medium">{getParticipantName(match.player1Id)}</span>
                                  <span className="text-sm">{match.player1Score ?? '-'}</span>
                                </div>
                                <div className={`flex justify-between items-center p-2 rounded ${
                                  match.winnerId === match.player2Id ? 'bg-green-100' : ''
                                }`}>
                                  <span className="text-sm font-medium">{getParticipantName(match.player2Id)}</span>
                                  <span className="text-sm">{match.player2Score ?? '-'}</span>
                                </div>
                              </div>
                              {match.spectatorCount > 0 && (
                                <p className="text-xs text-slate-500 mt-2">
                                  {match.spectatorCount} spectator{match.spectatorCount !== 1 ? 's' : ''}
                                </p>
                              )}
                              {!tournament.operationsEnabled && match.status==='tiebreak_pending' && canPerform('start_tournament') && <button className="text-sm text-primary-600 mt-3" disabled={actionLoading!==null} onClick={async()=>{setActionLoading('replay');try{await adminNakama.rpc('admin_replay_tournament_tiebreak',{matchId:match.id});await tournamentQuery.refetch();toastSuccess('Tiebreak replay is ready for player check-in.');}catch(e){toastError(getErrorMessage(e));}finally{setActionLoading(null);}}}>Prepare tiebreak replay</button>}
                              {!tournament.operationsEnabled && match.status !== 'completed' && match.player1Id && match.player2Id && (
                                <div className="mt-3 flex justify-end">
                                  <button
                                    onClick={() => setReportMatch(match)}
                                    disabled={actionLoading !== null}
                                    className="text-xs text-primary-600 hover:text-primary-800"
                                  >
                                    Report Result
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Placement Bonuses */}
      {tournament.rewards && Object.keys(tournament.rewards).length > 0 && (
        <div className="tournament-detail-section">
          <h3 className="font-medium text-slate-900 mb-3">Placement Bonuses</h3>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {Object.entries(tournament.rewards).map(([place, reward]) => {
              const rewardValue = reward as RewardEntry;
              return (
              <div key={place} className="tournament-prize">
                <p className="font-medium text-slate-800 capitalize">{place}</p>
                {rewardValue.competition_points ? <p className="text-xs text-green-600">+{rewardValue.competition_points} competition points</p> : null}
                {rewardValue.mmr_bonus ? <p className="text-xs text-green-600">+{rewardValue.mmr_bonus} MMR</p> : null}
                {rewardValue.coins ? <p className="text-xs text-amber-700">+{rewardValue.coins} coins</p> : null}
                {rewardValue.badge ? <p className="text-xs text-blue-700">Badge: {rewardValue.badge}</p> : null}
              </div>
              );
            })}
          </div>
        </div>
      )}

      {tournament.contentFrozenAt&&<p className="mt-5 text-sm text-slate-600">Question bank and bot settings fixed at {new Date(tournament.contentFrozenAt).toLocaleString()}. Later library edits do not change this event.</p>}
      {showEditModal && (
        <Modal open onClose={() => setShowEditModal(false)} ariaLabel="Edit tournament">
          <div className="tournament-editor-dialog">
            <TournamentSetup
              tournament={tournament}
              onClose={() => setShowEditModal(false)}
              onSaved={() => setShowEditModal(false)}
            />
          </div>
        </Modal>
      )}

      {reportMatch && (
        <ReportResultModal
          tournamentId={id!}
          match={reportMatch}
          participants={participants}
          onClose={() => setReportMatch(null)}
          onReported={() => {
            setReportMatch(null);
          }}
        />
      )}

      {/* Seed Edit Modal */}
      {seedEditParticipant && (
        <SeedEditModal
          participant={seedEditParticipant}
          tournamentId={id!}
          bracketSize={tournament.bracketSize}
          onClose={() => setSeedEditParticipant(null)}
          onSaved={() => {
            setSeedEditParticipant(null);
          }}
        />
      )}

      {/* Participant Action Confirmation Modal */}
      {participantAction && (
        <Modal open onClose={() => setParticipantAction(null)} ariaLabel="Participant action confirmation">
          <div className="bg-white rounded-lg p-6 w-full max-w-md">
            <h2 className={`text-xl font-bold mb-4 ${participantAction.action === 'disqualify' ? 'text-purple-600' : 'text-orange-600'}`}>
              {participantAction.action === 'disqualify' ? 'Disqualify' : 'Forfeit'} Participant
            </h2>
            <p className="text-slate-600 mb-4">
              Are you sure you want to {participantAction.action}{' '}
              <strong>{participantAction.participant.displayName}</strong>?
            </p>
            <p className="text-sm text-slate-500 mb-4">
              {participantAction.action === 'disqualify'
                ? 'Disqualification is typically for rule violations. The opponent will automatically advance.'
                : 'Forfeit is used when a player cannot continue. The opponent will automatically advance.'}
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setParticipantAction(null)}
                className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={participantAction.action === 'disqualify' ? handleDisqualifyParticipant : handleForfeitParticipant}
                disabled={actionLoading === 'disqualify' || actionLoading === 'forfeit'}
                className={`px-4 py-2 text-white rounded-lg disabled:opacity-50 ${
                  participantAction.action === 'disqualify'
                    ? 'bg-purple-600 hover:bg-purple-700'
                    : 'bg-orange-600 hover:bg-orange-700'
                }`}
              >
                {actionLoading === participantAction.action ? 'Processing...' : `Confirm ${participantAction.action === 'disqualify' ? 'Disqualify' : 'Forfeit'}`}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ReportResultModal({
  tournamentId,
  match,
  participants,
  onClose,
  onReported,
}: {
  tournamentId: string;
  match: TournamentMatch;
  participants: Participant[];
  onClose: () => void;
  onReported: () => void;
}) {
  const reportResultMutation = useReportTournamentMatchResultMutation();
  const player1 = participants.find((p) => p.id === match.player1Id) || null;
  const player2 = participants.find((p) => p.id === match.player2Id) || null;
  const [winnerChoice, setWinnerChoice] = useState<'player1' | 'player2' | ''>('');
  const [player1Score, setPlayer1Score] = useState(match.player1Score?.toString() || '');
  const [player2Score, setPlayer2Score] = useState(match.player2Score?.toString() || '');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async () => {
    if (!winnerChoice) {
      setError('Select a winner.');
      return;
    }

    const winnerUserId = winnerChoice === 'player1' ? player1?.userId : player2?.userId;
    const winnerIsBot = winnerChoice === 'player1' ? !!player1?.isBot : !!player2?.isBot;
    const winnerId = winnerIsBot ? null : (winnerUserId || null);
    if (!winnerIsBot && !winnerId) {
      setError('Winner information missing.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await reportResultMutation.mutateAsync({
        tournamentId,
        tournamentMatchId: match.id,
        winnerSlot: winnerChoice === 'player1' ? 1 : 2,
        winnerId,
        player1Score: Number(player1Score || 0),
        player2Score: Number(player2Score || 0),
      });
      onReported();
    } catch (submitError: unknown) {
      console.error('Error reporting match result:', submitError);
      const errorMessage = getErrorMessage(submitError, 'Result unconfirmed. Check the match before submitting again.');
      setError(errorMessage);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal open onClose={onClose} ariaLabel="Report match result">
      <div className="bg-white rounded-lg p-6 w-full max-w-lg">
        <h2 className="text-xl font-bold mb-4">Report Match Result</h2>

        {error && (
          <div className="p-3 bg-yellow-50 border border-yellow-200 rounded-lg text-sm text-yellow-800 mb-4">
            {error}
          </div>
        )}

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-sm text-slate-500 mb-1">Player 1</p>
              <p className="font-medium text-slate-800">{player1?.displayName || 'TBD'}</p>
              <input
                type="number"
                value={player1Score}
                onChange={(e) => setPlayer1Score(e.target.value)}
                className="mt-2 w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-primary-500"
                placeholder="Score"
              />
            </div>
            <div>
              <p className="text-sm text-slate-500 mb-1">Player 2</p>
              <p className="font-medium text-slate-800">{player2?.displayName || 'TBD'}</p>
              <input
                type="number"
                value={player2Score}
                onChange={(e) => setPlayer2Score(e.target.value)}
                className="mt-2 w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-primary-500"
                placeholder="Score"
              />
            </div>
          </div>

          <div>
            <p className="text-sm text-slate-500 mb-2">Winner</p>
            <div className="flex gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  checked={winnerChoice === 'player1'}
                  onChange={() => setWinnerChoice('player1')}
                />
                {player1?.displayName || 'Player 1'}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  checked={winnerChoice === 'player2'}
                  onChange={() => setWinnerChoice('player2')}
                />
                {player2?.displayName || 'Player 2'}
              </label>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-4 mt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting}
            className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50"
          >
            {isSubmitting ? 'Reporting...' : 'Report Result'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function SeedEditModal({
  participant,
  tournamentId,
  bracketSize,
  onClose,
  onSaved,
}: {
  participant: Participant;
  tournamentId: string;
  bracketSize: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const updateSeedMutation = useUpdateTournamentParticipantSeedMutation();
  const [newSeed, setNewSeed] = useState(participant.seedNumber?.toString() || '');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    const seedNum = parseInt(newSeed);
    if (isNaN(seedNum) || seedNum < 1) {
      setError('Enter a valid seed number (1 or higher).');
      return;
    }
    if (seedNum > bracketSize) {
      setError(`Seed cannot exceed bracket size (${bracketSize}).`);
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      await updateSeedMutation.mutateAsync({
        tournamentId,
        participantId: participant.id,
        newSeed: seedNum,
      });
      onSaved();
    } catch (saveError: unknown) {
      console.error('Error updating seed:', saveError);
      const errorMessage = getErrorMessage(saveError, 'Seed update unconfirmed. Refresh the bracket.');
      setError(errorMessage);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} ariaLabel="Edit seed">
      <div className="bg-white rounded-lg p-6 w-full max-w-md">
        <h2 className="text-xl font-bold mb-4">Edit Seed</h2>
        <p className="text-slate-600 mb-4">
          Editing seed for <strong>{participant.displayName}</strong>
        </p>

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 mb-4">
            {error}
          </div>
        )}

        <div className="mb-4">
          <label className="block text-sm font-medium text-slate-700 mb-1">
            Seed Number (1-{bracketSize})
          </label>
          <input
            type="number"
            value={newSeed}
            onChange={(e) => setNewSeed(e.target.value)}
            min={1}
            max={bracketSize}
            className="w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-primary-500"
          />
          <p className="text-xs text-slate-500 mt-1">
            Current seed: {participant.seedNumber || 'Not assigned'}
          </p>
        </div>

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-slate-300 rounded-lg hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50"
          >
            {isSaving ? 'Saving...' : 'Save Seed'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
