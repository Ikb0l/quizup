import type { Tournament, TournamentMatch, TournamentParticipant } from '../../stores/tournamentStore';

export type TournamentMomentKind = 'registered' | 'advance' | 'champion' | 'comeback';
export type TournamentMoment = { kind: TournamentMomentKind; key: string; tournamentId: string; ownerId: string };
type Detail = { tournament: Tournament; isRegistered: boolean; participants: TournamentParticipant[]; matches: TournamentMatch[] };
type Observation = { registered: boolean; champion: boolean; resolved: Set<string>; seen: Set<string> };
const resolved = (match: TournamentMatch) => ['completed', 'forfeit', 'bye'].includes(match.status);

/** Observe confirmed changes, including a return from a match; opening old results is silent. */
export function createTournamentMomentTracker() {
  let owner: string | null = null;
  const events = new Map<string, Observation>();
  return {
    clear() { owner = null; events.clear(); },
    observe(ownerId: string | null, detail: Detail | null): TournamentMoment | null {
      if (ownerId !== owner) { events.clear(); owner = ownerId; }
      if (!ownerId || !detail) return null;
      const { tournament, participants, matches } = detail;
      const self = participants.find(player => player.userId === ownerId);
      const own = matches.filter(match => (match.player1UserId === ownerId || match.player2UserId === ownerId)
        || !!self && (match.player1Id === self.id || match.player2Id === self.id));
      const won = (match: TournamentMatch) => match.winnerUserId === ownerId || !!self && match.winnerId === self.id;
      const champion = tournament.status === 'completed' && !!self && (self.status === 'winner' || self.finalPlacement === 1);
      const prior = events.get(tournament.id);
      const current: Observation = { registered: detail.isRegistered, champion, resolved: new Set([...(prior?.resolved || []), ...own.filter(resolved).map(match => match.id)]), seen: prior?.seen || new Set(champion ? [`champion:${tournament.id}`] : []) };
      events.set(tournament.id, current);
      if (events.size > 32) events.delete(events.keys().next().value!);
      if (!prior || tournament.status === 'cancelled') return null;
      let kind: TournamentMomentKind | undefined, source = tournament.id;
      const newlyResolved = own.filter(match => resolved(match) && !prior.resolved.has(match.id));
      // A best-of game, tie, bye, or unresolved score never announces a round win.
      const win = newlyResolved.filter(match => match.status === 'completed' && won(match))
        .sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || '') || b.roundNumber - a.roundNumber)[0];
      if (champion && !prior.champion) kind = 'champion';
      else if (win && self && !['eliminated', 'forfeited', 'disqualified'].includes(self.status)) { kind = 'advance'; source = win.id; }
      else if (tournament.format === 'double_elimination' && self?.status === 'active'
        && newlyResolved.some(match => match.status === 'completed' && match.winnerId && !won(match))
        && own.some(match => match.bracketType === 'losers' && ['pending', 'ready', 'in_progress'].includes(match.status))) {
        kind = 'comeback'; source = newlyResolved.find(match => !won(match))!.id;
      } else if (detail.isRegistered && !prior.registered && ['registration', 'upcoming'].includes(tournament.status)) kind = 'registered';
      if (!kind) return null;
      const key = `${kind}:${source}`;
      if (current.seen.has(key)) return null;
      current.seen.add(key);
      return { kind, key, tournamentId: tournament.id, ownerId };
    },
  };
}
