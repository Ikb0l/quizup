import { create } from 'zustand';
import { useAuthStore } from '../stores/authStore';
import { useProgressionStore } from '../stores/progressionStore';
import { useTournamentStore } from '../stores/tournamentStore';
import { createTournamentMomentTracker, type TournamentMoment } from '../components/tournament/tournamentMoments';

const tracker = createTournamentMomentTracker();
const useMomentStore = create<{ moment: TournamentMoment | null }>(() => ({ moment: null }));
let dismissTimer: ReturnType<typeof setTimeout> | undefined;
const clear = () => {
  clearTimeout(dismissTimer);
  useMomentStore.setState({ moment: null });
};
useAuthStore.subscribe((next, previous) => {
  if (next.user?.userId !== previous.user?.userId) { tracker.clear(); clear(); }
});
useTournamentStore.subscribe((next, previous) => {
  if (next.currentTournament === previous.currentTournament) return;
  if (!next.currentTournament) { clear(); return; }
  const active = useMomentStore.getState().moment;
  // A refresh may invalidate the current message without producing a new moment.
  if (active && (active.tournamentId !== next.currentTournament.tournament.id
    || next.currentTournament.tournament.status === 'cancelled'
    || (active.kind === 'registered' && !next.currentTournament.isRegistered))) clear();
  const moment = tracker.observe(useAuthStore.getState().user?.userId || null, next.currentTournament);
  if (!moment || document.hidden || useProgressionStore.getState().snapshot?.preferences.celebrationsEnabled === false) return;
  clearTimeout(dismissTimer);
  useMomentStore.setState({ moment });
  dismissTimer = setTimeout(clear, 6500);
});

export function useTournamentMoment(tournamentId: string) {
  const ownerId = useAuthStore(state => state.user?.userId || null);
  const detail = useTournamentStore(state => state.currentTournament);
  const celebrations = useProgressionStore(state => state.snapshot?.preferences.celebrationsEnabled !== false);
  const moment = useMomentStore(state => state.moment);
  return celebrations && moment?.ownerId === ownerId && moment.tournamentId === tournamentId
    && detail?.tournament.id === tournamentId && detail.tournament.status !== 'cancelled' ? moment : null;
}
