import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TournamentMatch, TournamentParticipant } from '../../../stores/tournamentStore';
import { PlayerPortrait } from '../../social/SocialUI';
import { CheckIcon, ChevronRightIcon, TrophyIcon } from '../../ui/Icons';
import { TournamentRoundLine } from '../TournamentMotion';

type Props = {
  matches: TournamentMatch[];
  participants: TournamentParticipant[];
  currentUserId: string | null;
  isPaused: boolean;
  isCancelled: boolean;
  isCompleted: boolean;
  canParticipate: boolean;
  allowSpectators: boolean;
  busy: boolean;
  onPlay: (match: TournamentMatch) => void;
  onWatch: (id: string) => void;
};

function readRound() {
  return new URLSearchParams(window.location.hash.split('?')[1] || '').get('round');
}

export function TournamentRounds({
  matches,
  participants,
  currentUserId,
  isPaused,
  isCancelled,
  isCompleted,
  canParticipate,
  allowSpectators,
  busy,
  onPlay,
  onWatch,
}: Props) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string | null>(readRound);
  const [jumpRequest, setJumpRequest] = useState(0);
  const jumpTarget = useRef<string | null>(null);
  const matchRefs = useRef(new Map<string, HTMLElement>());
  const pickerRef = useRef<HTMLElement>(null);
  const selectRound = (round: string) => {
    setSelected(round);
    const [path, query = ''] = window.location.hash.split('?');
    const params = new URLSearchParams(query);
    params.set('round', round);
    window.history.replaceState(window.history.state, '', `${path}?${params}`);
  };
  useEffect(() => {
    const sync = () => setSelected(readRound());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);
  const participantMap = new Map(participants.map((participant) => [participant.id, participant]));
  const ownsMatch = (match: TournamentMatch) =>
    Boolean(
      currentUserId &&
      ((match.player1UserId || participantMap.get(match.player1Id || '')?.userId) === currentUserId ||
        (match.player2UserId || participantMap.get(match.player2Id || '')?.userId) === currentUserId)
    );
  const groups = new Map<string, { key: string; type: string; round: number; matches: TournamentMatch[] }>();
  for (const match of matches) {
    const type = match.bracketType || 'winners';
    const key = `${type}:${match.roundNumber}`;
    const group = groups.get(key) || { key, type, round: match.roundNumber, matches: [] };
    group.matches.push(match);
    groups.set(key, group);
  }
  const order = (type: string) => (type === 'grand_final' ? 2 : type === 'losers' ? 1 : 0);
  const rounds = [...groups.values()].sort((a, b) => order(a.type) - order(b.type) || a.round - b.round);
  const nextMatch = matches.find(
    (match) => ownsMatch(match) && ['ready', 'in_progress'].includes(match.status)
  );
  const ownTarget = nextMatch || [...matches]
    .filter(ownsMatch)
    .sort((a, b) => order(b.bracketType || 'winners') - order(a.bracketType || 'winners') ||
      b.roundNumber - a.roundNumber || b.matchNumber - a.matchNumber)[0];
  const suggested = nextMatch
    ? `${nextMatch.bracketType || 'winners'}:${nextMatch.roundNumber}`
    : rounds.find((round) => round.matches.some((match) => ['ready', 'in_progress'].includes(match.status)))
        ?.key;
  const active =
    rounds.find((round) => round.key === selected) ||
    rounds.find((round) => round.key === suggested) ||
    rounds[0];
  const activeIndex = rounds.indexOf(active);
  useEffect(() => {
    const picker = pickerRef.current;
    const selectedButton = picker?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!picker || !selectedButton) return;
    // Reveal only the selected round horizontally; preserve the page's reading position.
    const bounds = picker.getBoundingClientRect();
    const selectedBounds = selectedButton.getBoundingClientRect();
    if (selectedBounds.left < bounds.left) picker.scrollLeft += selectedBounds.left - bounds.left;
    else if (selectedBounds.right > bounds.right) picker.scrollLeft += selectedBounds.right - bounds.right;
  }, [active?.key]);
  useEffect(() => {
    if (!jumpTarget.current) return;
    const card = matchRefs.current.get(jumpTarget.current);
    if (!card) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.classList.contains('reduced-motion');
    // Explicit navigation reveals the actual pairing, not just its 64-match round.
    card.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
    jumpTarget.current = null;
  }, [active?.key, jumpRequest]);
  const hasLosers = rounds.some((round) => round.type === 'losers');
  const roundLabel = (round: typeof active) => {
    if (round.type === 'grand_final')
      return round.matches.some((match) => match.matchNumber === 2)
        ? t('tournament2026.grandFinalReset', 'Grand final · reset')
        : t('tournaments.bracket.grandFinal', 'Grand final');
    const lastRound = Math.max(
      ...rounds.filter((item) => item.type === round.type).map((item) => item.round)
    );
    if (round.type !== 'losers') {
      if (round.round === lastRound) return t('tournaments.bracket.finals', 'Final');
      if (round.round === lastRound - 1) return t('tournaments.bracket.semifinals', 'Semifinals');
      if (round.round === lastRound - 2) return t('tournaments.bracket.quarterfinals', 'Quarterfinals');
    }
    return t('tournaments.bracket.round', { round: round.round, defaultValue: 'Round {{round}}' });
  };
  const bracketLabel = (type: string) =>
    type === 'losers'
      ? t('tournaments.bracket.losers', 'Losers bracket')
      : type === 'grand_final'
        ? t('tournaments.bracket.grandFinal', 'Grand final')
        : t('tournaments.bracket.winners', 'Winners bracket');
  if (!active)
    return (
      <div className="tdetail-empty">
        <TrophyIcon size={32} />
        <h2>{t('tournament2026.bracketPreparing', 'The draw is on its way')}</h2>
        <p>{t('tournaments.detail.bracketSoon', 'Bracket will appear when tournament starts.')}</p>
      </div>
    );
  return (
    <section className="tdetail-rounds">
      <div className="tdetail-section-heading">
        <div>
          <h2>{t('tournamentDetail.roundProgress', 'Round progress')}</h2>
        </div>
        {ownTarget && (
          <button
            className="tdetail-text-button"
            onClick={() => {
              selectRound(`${ownTarget.bracketType || 'winners'}:${ownTarget.roundNumber}`);
              jumpTarget.current = ownTarget.id;
              setJumpRequest((request) => request + 1);
            }}
          >
            {t('tournaments.bracket.jumpToMyMatch', 'My match')}
          </button>
        )}
      </div>
      <nav
        ref={pickerRef}
        className="tdetail-round-picker"
        aria-label={t('tournament2026.chooseRound', 'Choose a round')}
      >
        {rounds.map((round) => (
          <button
            key={round.key}
            aria-pressed={round.key === active.key}
            onClick={() => selectRound(round.key)}
          >
            <TournamentRoundLine fraction={round.matches.filter(match => ['completed', 'bye', 'forfeit'].includes(match.status)).length / Math.max(1, round.matches.length)} />
            {hasLosers && <small>{bracketLabel(round.type)}</small>}
            <span>{roundLabel(round)}</span>
            <small>
              {round.matches.filter((match) => ['completed', 'bye', 'forfeit'].includes(match.status)).length}
              /{round.matches.length}
            </small>
          </button>
        ))}
      </nav>
      <div className="tdetail-round-heading">
        <div>
          <h3>{roundLabel(active)}</h3>
          <p>
            {hasLosers ? bracketLabel(active.type) + ' · ' : ''}
            {t('tournament2026.matchCount', {
              count: active.matches.length,
              defaultValue: '{{count}} matches',
            })}
          </p>
        </div>
        <div className="tdetail-round-arrows">
          <button
            disabled={activeIndex <= 0}
            onClick={() => selectRound(rounds[activeIndex - 1].key)}
            aria-label={t('tournament2026.previousRound', 'Previous round')}
          >
            <ChevronRightIcon size={20} />
          </button>
          <button
            disabled={activeIndex === rounds.length - 1}
            onClick={() => selectRound(rounds[activeIndex + 1].key)}
            aria-label={t('tournament2026.nextRound', 'Next round')}
          >
            <ChevronRightIcon size={20} />
          </button>
        </div>
      </div>
      <div className="tdetail-match-grid" key={active.key}>
        {[...active.matches]
          .sort((a, b) => a.matchNumber - b.matchNumber)
          .map((match) => {
            const own = ownsMatch(match);
            const live = match.status === 'in_progress';
            const canPlay =
              own &&
              canParticipate &&
              !isCompleted &&
              match.player1Id &&
              match.player2Id &&
              !isCancelled &&
              (live || (match.status === 'ready' && !isPaused));
            const canWatch =
              !own && allowSpectators && live && match.nakamaMatchId && !isCancelled && !isCompleted;
            const bestOf = match.bestOf || 1;
            return (
              <article
                className="tdetail-match"
                data-own={own || undefined}
                data-status={match.status}
                key={match.id}
                tabIndex={-1}
                ref={(element) => {
                  if (element) matchRefs.current.set(match.id, element);
                  else matchRefs.current.delete(match.id);
                }}
              >
                <header>
                  <span>
                    {t('tournament2026.matchNumber', {
                      number: match.matchNumber,
                      defaultValue: 'Match {{number}}',
                    })}
                  </span>
                  <span className="tdetail-match__status" data-live={live || undefined}>
                    {t(
                      `tournaments.matchStatus.${live ? 'live' : match.status}`,
                      match.status.replaceAll('_', ' ')
                    )}
                  </span>
                </header>
                {[1, 2].map((side) => {
                  const id = side === 1 ? match.player1Id : match.player2Id;
                  const participant = participantMap.get(id || '');
                  const userId =
                    (side === 1 ? match.player1UserId : match.player2UserId) || participant?.userId;
                  const bot = participant?.isBot || (side === 1 ? match.player1IsBot : match.player2IsBot);
                  const score = side === 1 ? match.player1Score : match.player2Score;
                  const winner = Boolean(id && match.winnerId === id);
                  const name =
                    participant?.displayName ||
                    (match.status === 'bye'
                      ? t('tournaments.bracket.bye', 'BYE')
                      : t('tournaments.playerTbd', 'TBD'));
                  return (
                    <div className="tdetail-match__player" data-winner={winner || undefined} key={side}>
                      {participant ? (
                        <PlayerPortrait name={name} />
                      ) : (
                        <span className="tdetail-match__unknown" aria-hidden="true">
                          —
                        </span>
                      )}
                      <span className="tdetail-match__name">
                        <strong>{name}</strong>
                        {currentUserId && userId === currentUserId ? (
                          <small>{t('tournaments.bracket.you', 'You')}</small>
                        ) : bot ? (
                          <small>{t('tournaments.participantStatus.bot', 'BOT')}</small>
                        ) : null}
                      </span>
                      {winner && (
                        <span aria-label={t('tournaments.badges.winner', 'Winner')} role="img">
                          <CheckIcon size={17} />
                        </span>
                      )}
                      <strong
                        className="tdetail-match__score"
                        key={`${side}:${score}`}
                        aria-label={t('tournament2026.playerScore', {
                          name,
                          score: score ?? '—',
                          defaultValue: '{{name}}: {{score}} points',
                        })}
                      >
                        {score ?? '—'}
                      </strong>
                    </div>
                  );
                })}
                {bestOf > 1 && (
                  <p className="tdetail-match__series">
                    {t('tournaments.seriesLabel', {
                      bestOf,
                      wins1: match.seriesWinsPlayer1 || 0,
                      wins2: match.seriesWinsPlayer2 || 0,
                      defaultValue: 'Bo{{bestOf}} · {{wins1}}:{{wins2}}',
                    })}
                  </p>
                )}
                {(canPlay || canWatch) && (
                  <footer>
                    {canPlay ? (
                      <button className="tdetail-button" disabled={busy} onClick={() => onPlay(match)}>
                        {live
                          ? t('tournamentDetail.resumeMatch', 'Resume match')
                          : t('tournaments.actions.playMatch', 'Play match')}
                      </button>
                    ) : (
                      <button
                        className="tdetail-button tdetail-button--secondary"
                        disabled={busy}
                        onClick={() => onWatch(match.nakamaMatchId!)}
                      >
                        {t('tournaments.actions.watch', 'Watch')}
                      </button>
                    )}
                  </footer>
                )}
              </article>
            );
          })}
      </div>
    </section>
  );
}
