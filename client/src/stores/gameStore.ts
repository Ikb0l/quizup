import type { SeasonMatchPublic, SeasonMatchResult } from '../shared/types/seasons';
import type { MatchConductData } from '../shared/lib/nakama';
// Game and Matchmaking Store
import { create } from 'zustand';
import nakama, {
  type MatchmakerMatched,
  type QuestionData,
  type RoundIntroData,
  type MediaPreflightData,
  type MatchCountdownData,
  type AnswerRevealData,
  type MatchEndData,
  type MatchReviewData,
  type MatchReviewItem,
  type ConnectionState,
  type MatchPacingData,
  type MatchMode,
  type MatchRatingPolicyData,
  type QueueRatingMode,
} from '../shared/lib/nakama';
import { gameSounds } from '../lib/audio';
import { normalizeFeedbackSnapshot, type FeedbackSnapshot } from '../lib/gameplay/matchFeedback';
import { isStreakMilestone, streakLength, streakTier } from '../lib/gameplay/streakMilestones';
import { preloadQuestionImage } from '../shared/lib/questionImageCache';
import { notifyIfAllowed } from '../lib/notifications';
import { useSettingsStore } from './settingsStore';
import { useProfileStore } from './profileStore';
import { useLeaderboardStore } from './leaderboardStore';
import { useCategoryStore } from './categoryStore';
import { useAuthStore } from './authStore';

export const DISCONNECT_GRACE_MS = 60000;
const MANUAL_RECONNECT_COOLDOWN_MS = 2000;
// The server decides whether a persisted match is still joinable.
// A match may be active for much longer than the disconnect grace window.

let searchGeneration = 0;

interface LeaveOperation {
  matchId: string;
  owner: string | null;
  result: MatchEndData | null;
  complete: () => void;
}
let leaveOperation: LeaveOperation | null = null;

const newStartupOperationId = (): string => (
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`
);

const abandonStartup = (owner: string | null, operationId: string, matchId?: string): void => {
  if (!owner || owner !== getSessionUserId()) return;
  void nakama.abandonMatchStartup(operationId, matchId).catch(error => {
    console.warn('Could not immediately abandon an unjoined match startup:', error);
  });
};

const MATCH_STORAGE_KEY = 'iqb:active_match';
const PENDING_RESULTS_STORAGE_KEY = 'iqb:pending_results:';
const TOURNAMENT_REJOIN_SUPPRESS_KEY = 'iqb:tournament_rejoin_suppress';
const TOURNAMENT_REJOIN_SUPPRESS_MS = 10 * 60 * 1000;

export interface GameMatchPacing {
  feedback?: FeedbackSnapshot;
  preset: string;
  countdownSeconds: number;
  revealDelayMs: number;
  questionReadMs: number;
  roundIntroMs: number;
  revealSuspenseMs: number;
  revealRevealMs: number;
  revealEffectsMs: number;
  revealScoresMs: number;
  roundPulseEnabled: boolean;
  roundPulseStartDelayMs: number;
  roundPulseCompleteDelayMs: number;
}

export const DEFAULT_MATCH_PACING: GameMatchPacing = {
  preset: 'classic',
  countdownSeconds: 3,
  revealDelayMs: 5000,
  questionReadMs: 2000,
  roundIntroMs: 1200,
  revealSuspenseMs: 500,
  revealRevealMs: 1300,
  revealEffectsMs: 2000,
  revealScoresMs: 2000,
  roundPulseEnabled: true,
  roundPulseStartDelayMs: 300,
  roundPulseCompleteDelayMs: 1200,
};

const clampWhole = (value: unknown, fallback: number, minValue: number, maxValue: number): number => {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  const rounded = Math.floor(parsed);
  if (rounded < minValue) return minValue;
  if (rounded > maxValue) return maxValue;
  return rounded;
};

const normalizeMatchPacing = (
  incoming?: MatchPacingData | null,
  fallback: GameMatchPacing = DEFAULT_MATCH_PACING
): GameMatchPacing => {
  const source = incoming && typeof incoming === 'object' ? incoming : {};
  return {
    feedback: source.feedback ? normalizeFeedbackSnapshot(source.feedback) : fallback.feedback,
    preset: typeof source.preset === 'string' && source.preset.trim().length > 0
      ? source.preset.trim().toLowerCase()
      : fallback.preset,
    countdownSeconds: clampWhole(source.countdownSeconds, fallback.countdownSeconds, 0, 15),
    revealDelayMs: clampWhole(source.revealDelayMs, fallback.revealDelayMs, 0, 60000),
    questionReadMs: clampWhole(source.questionReadMs, fallback.questionReadMs, 0, 10000),
    roundIntroMs: clampWhole(source.roundIntroMs, fallback.roundIntroMs, 0, 10000),
    revealSuspenseMs: clampWhole(source.revealSuspenseMs, fallback.revealSuspenseMs, 0, 60000),
    revealRevealMs: clampWhole(source.revealRevealMs, fallback.revealRevealMs, 0, 60000),
    revealEffectsMs: clampWhole(source.revealEffectsMs, fallback.revealEffectsMs, 0, 60000),
    revealScoresMs: clampWhole(source.revealScoresMs, fallback.revealScoresMs, 0, 60000),
    roundPulseEnabled: typeof source.roundPulseEnabled === 'boolean'
      ? source.roundPulseEnabled
      : fallback.roundPulseEnabled,
    roundPulseStartDelayMs: clampWhole(source.roundPulseStartDelayMs, fallback.roundPulseStartDelayMs, 0, 60000),
    roundPulseCompleteDelayMs: clampWhole(source.roundPulseCompleteDelayMs, fallback.roundPulseCompleteDelayMs, 0, 60000),
  };
};

type SuppressedTournamentRejoin = {
  matchId: string;
  suppressedAt: number;
  suppressUntil: number;
};

export type StoredMatchInfo = {
  matchId: string;
  token?: string | null;
  metadata?: Record<string, unknown> | null;
  userId?: string | null;
  savedAt: number;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
);

const getSessionUserId = (): string | null => {
  const session = nakama.getSession();
  return session?.user_id || null;
};

function refreshMatchRatings(category: string | null, mode: MatchMode | null, spectator: boolean): void {
  if (spectator || !mode || mode === 'practice') return;
  const owner = getSessionUserId();
  if (!owner) return;
  // Mark only boards whose ranking may have changed. The visible leaderboard
  // refreshes on navigation instead of issuing three speculative requests.
  useLeaderboardStore.getState().invalidateMatch(category);
  const refreshProfile = () => {
    if (owner !== getSessionUserId()) return;
    // Account summaries and tournament eligibility use the auth profile, while
    // the profile page uses the detailed store. Refresh both after commitment,
    // including a late result or surrender that never mounts Results.
    void useAuthStore.getState().refreshProfile();
    void useProfileStore.getState().fetchProfile();
  };
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(refreshProfile, { timeout: 1500 });
  } else {
    globalThis.setTimeout(refreshProfile, 0);
  }
}

export const loadStoredMatch = (expectedUserId?: string | null): StoredMatchInfo | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(MATCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredMatchInfo;
    const normalizedToken = parsed?.token == null
      ? null
      : (typeof parsed.token === 'string' ? parsed.token : null);
    const normalizedMetadata = parsed?.metadata == null
      ? null
      : (isPlainObject(parsed.metadata) ? parsed.metadata : null);
    const normalizedUserId = typeof parsed?.userId === 'string' && parsed.userId.length > 0
      ? parsed.userId
      : null;

    const isValid =
      !!parsed
      && typeof parsed.matchId === 'string'
      && parsed.matchId.length > 0
      && parsed.matchId.length <= 200
      && parsed.matchId === parsed.matchId.trim()
      && typeof parsed.savedAt === 'number'
      && Number.isFinite(parsed.savedAt);

    if (!isValid) {
      clearStoredMatch();
      return null;
    }

    if (parsed.token != null && normalizedToken === null) {
      clearStoredMatch();
      return null;
    }

    if (parsed.metadata != null && normalizedMetadata === null) {
      clearStoredMatch();
      return null;
    }

    if (expectedUserId && normalizedUserId !== expectedUserId) {
      clearStoredMatch();
      return null;
    }

    return {
      matchId: parsed.matchId,
      token: normalizedToken,
      metadata: normalizedMetadata,
      userId: normalizedUserId,
      savedAt: parsed.savedAt,
    };
  } catch {
    clearStoredMatch();
    return null;
  }
};

const saveStoredMatch = (matchId: string, token?: string | null, metadata?: Record<string, unknown> | null) => {
  if (typeof window === 'undefined') return;
  try {
    const userId = getSessionUserId();
    const payload: StoredMatchInfo = {
      matchId,
      token: token || null,
      metadata: metadata || null,
      userId,
      savedAt: Date.now(),
    };
    window.localStorage.setItem(MATCH_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore persistence errors
  }
};

export const clearStoredMatch = () => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(MATCH_STORAGE_KEY);
  } catch {
    // Ignore persistence errors
  }
};

const isMatchEndData = (data: unknown): data is MatchEndData => {
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
  return record(data) && (data.winnerId === null || typeof data.winnerId === 'string')
    && (data.matchId == null || (typeof data.matchId === 'string' && data.matchId.length > 0 && data.matchId.length <= 200 && data.matchId.trim() === data.matchId))
    && (data.category == null || typeof data.category === 'string')
    && record(data.finalScores) && Object.values(data.finalScores).every(score => typeof score === 'number' && Number.isFinite(score))
    && record(data.mmrChanges) && record(data.playerStats)
    && (data.resultRevision == null || (Number.isInteger(data.resultRevision) && Number(data.resultRevision) >= 0))
    && (data.ratingPending == null || typeof data.ratingPending === 'boolean')
    && (data.mode == null || (typeof data.mode === 'string' && ['ranked', 'practice', 'challenge', 'bot', 'tournament'].includes(data.mode)));
};

type PendingMatchResult = {
  owner: string;
  matchId: string;
  category: string | null;
  mode: MatchMode;
  timer?: ReturnType<typeof setTimeout>;
  attempts: number;
};
const pendingMatchResults = new Map<string, PendingMatchResult>();

function persistPendingMatchResults(owner: string): void {
  if (typeof window === 'undefined') return;
  try {
    const records = [...pendingMatchResults.values()].filter(item => item.owner === owner)
      .map(({ matchId, category, mode }) => ({ matchId, category, mode }));
    if (records.length) window.localStorage.setItem(PENDING_RESULTS_STORAGE_KEY + owner, JSON.stringify(records));
    else window.localStorage.removeItem(PENDING_RESULTS_STORAGE_KEY + owner);
  } catch { /* Keep recovering in memory when local storage is unavailable. */ }
}

function forgetPendingMatchResult(matchId: string): void {
  const pending = pendingMatchResults.get(matchId);
  if (!pending) return;
  if (pending.timer !== undefined) clearTimeout(pending.timer);
  pendingMatchResults.delete(matchId);
  persistPendingMatchResults(pending.owner);
}

function finishPendingMatchResult(pending: PendingMatchResult): void {
  if (pending.owner !== getSessionUserId() || pendingMatchResults.get(pending.matchId) !== pending) return;
  forgetPendingMatchResult(pending.matchId);
  // A later match may already own the active-match recovery record.
  const saved = loadStoredMatch();
  if (saved?.userId === pending.owner && saved.matchId === pending.matchId) clearStoredMatch();
  refreshMatchRatings(pending.category, pending.mode, false);
}

function schedulePendingMatchResult(pending: PendingMatchResult, delay: number): void {
  pending.timer = setTimeout(() => { void recoverPendingMatchResult(pending); }, delay);
}

async function recoverPendingMatchResult(pending: PendingMatchResult): Promise<void> {
  const current = () => pending.owner === getSessionUserId() && pendingMatchResults.get(pending.matchId) === pending;
  if (!current()) return;
  pending.timer = undefined;
  try {
    const reply = await nakama.rpc<{ result: MatchEndData | null; accepted?: boolean; active?: boolean }>('get_match_result', { matchId: pending.matchId });
    if (!current()) return;
    if (isMatchEndData(reply.result) && reply.result.matchId === pending.matchId
      && reply.result.resultRevision !== 0 && !reply.result.ratingPending) {
      const state = useGameStore.getState();
      if (state.matchId === pending.matchId && state.phase === 'ended') state.handleMatchEnd(reply.result);
      else finishPendingMatchResult(pending);
    } else if (reply.accepted === false && reply.active === false) {
      // The server has neither a committed result nor a remaining live match.
      forgetPendingMatchResult(pending.matchId);
      const saved = loadStoredMatch();
      if (saved?.userId === pending.owner && saved.matchId === pending.matchId) clearStoredMatch();
    }
  } catch { /* Accepted results survive temporary network/service failures. */ }
  if (current()) schedulePendingMatchResult(pending, Math.min(30000, 5000 * ++pending.attempts));
}

function watchPendingMatchResult(matchId: string, category: string | null, mode: MatchMode): void {
  const owner = getSessionUserId();
  if (!owner || pendingMatchResults.has(matchId)) return;
  const pending: PendingMatchResult = { owner, matchId, category, mode, attempts: 0 };
  pendingMatchResults.set(matchId, pending);
  persistPendingMatchResults(owner);
  schedulePendingMatchResult(pending, 3000);
}

function restorePendingMatchResults(owner: string | null): void {
  // Object identity also fences HTTP replies from an earlier login to the same account.
  for (const pending of pendingMatchResults.values()) if (pending.timer !== undefined) clearTimeout(pending.timer);
  pendingMatchResults.clear();
  if (!owner || owner !== getSessionUserId() || typeof window === 'undefined') return;
  try {
    const records: unknown = JSON.parse(window.localStorage.getItem(PENDING_RESULTS_STORAGE_KEY + owner) || '[]');
    if (!Array.isArray(records)) return;
    for (const item of records) {
      if (!isPlainObject(item) || typeof item.matchId !== 'string' || !item.matchId.trim() || item.matchId.length > 200
        || !(item.category === null || typeof item.category === 'string')
        || !['ranked', 'practice', 'challenge', 'bot', 'tournament'].includes(String(item.mode))) continue;
      const pending: PendingMatchResult = { owner, matchId: item.matchId, category: item.category, mode: item.mode as MatchMode, attempts: 0 };
      pendingMatchResults.set(pending.matchId, pending);
    }
    for (const pending of pendingMatchResults.values()) schedulePendingMatchResult(pending, 3000);
  } catch { /* A malformed local record must not prevent signing in. */ }
}

const loadSuppressedTournamentRejoin = (): SuppressedTournamentRejoin | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TOURNAMENT_REJOIN_SUPPRESS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SuppressedTournamentRejoin>;
    if (!parsed || typeof parsed !== 'object') {
      window.localStorage.removeItem(TOURNAMENT_REJOIN_SUPPRESS_KEY);
      return null;
    }
    if (typeof parsed.matchId !== 'string' || !parsed.matchId) {
      window.localStorage.removeItem(TOURNAMENT_REJOIN_SUPPRESS_KEY);
      return null;
    }
    const suppressUntil = Number(parsed.suppressUntil);
    const suppressedAt = Number(parsed.suppressedAt);
    if (!Number.isFinite(suppressUntil) || !Number.isFinite(suppressedAt)) {
      window.localStorage.removeItem(TOURNAMENT_REJOIN_SUPPRESS_KEY);
      return null;
    }
    if (suppressUntil <= Date.now()) {
      window.localStorage.removeItem(TOURNAMENT_REJOIN_SUPPRESS_KEY);
      return null;
    }
    return {
      matchId: parsed.matchId,
      suppressedAt,
      suppressUntil,
    };
  } catch {
    try {
      window.localStorage.removeItem(TOURNAMENT_REJOIN_SUPPRESS_KEY);
    } catch {
      // Ignore persistence errors
    }
    return null;
  }
};

export const suppressTournamentRejoinPrompt = (matchId: string, durationMs = TOURNAMENT_REJOIN_SUPPRESS_MS) => {
  if (typeof window === 'undefined') return;
  if (!matchId) return;
  const now = Date.now();
  const payload: SuppressedTournamentRejoin = {
    matchId,
    suppressedAt: now,
    suppressUntil: now + Math.max(1000, durationMs),
  };
  try {
    window.localStorage.setItem(TOURNAMENT_REJOIN_SUPPRESS_KEY, JSON.stringify(payload));
  } catch {
    // Ignore persistence errors
  }
};

export const shouldSuppressTournamentRejoinPrompt = (matchId?: string | null): boolean => {
  const suppressed = loadSuppressedTournamentRejoin();
  if (!suppressed) return false;
  if (!matchId) return true;
  return suppressed.matchId === matchId;
};

const storedMatch = loadStoredMatch(getSessionUserId());

const matchErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (isPlainObject(error) && typeof error.message === 'string') return error.message;
  if (isPlainObject(error) && isPlainObject(error.error) && typeof error.error.message === 'string') return error.error.message;
  return String(error);
};

const inactiveMatchMessage = (message: string): boolean =>
  /match (?:is )?(?:not found|does not exist|no longer (?:active|exists)|already ended|has ended)/.test(message)
  || /(?:invalid match (?:id|identity)|match (?:id|identity) (?:is )?invalid)/.test(message)
  || message.includes('reconnect allowance has expired');

const getReconnectErrorMessage = (error: unknown): string => {
  const message = matchErrorMessage(error);
  const normalized = message.toLowerCase();
  if (inactiveMatchMessage(normalized)) {
    return 'Match is no longer active.';
  }
  if (normalized.includes('forbidden') || normalized.includes('unauthorized')) {
    return 'You cannot rejoin this match.';
  }
  if (normalized.includes('connect') || normalized.includes('network') || normalized.includes('socket')) {
    return 'Network error. Please try again.';
  }
  return 'Failed to reconnect. Please try again.';
};

const isTerminalReconnectError = (error: unknown): boolean => {
  const message = matchErrorMessage(error);
  const normalized = message.toLowerCase();
  return (
    inactiveMatchMessage(normalized)
    || normalized.includes('this match is not owned by your account')
  );
};

export type StoredMatchRecovery = { match: StoredMatchInfo | null; status: 'active' | 'pending' | 'unknown' | 'none'; result?: MatchEndData };

export async function checkStoredMatchRecovery(owner: string): Promise<StoredMatchRecovery> {
  if (!owner || owner !== getSessionUserId()) return { match: null, status: 'none' };
  const match = loadStoredMatch(owner), generation = searchGeneration;
  if (!match) return { match: null, status: 'none' };
  const current = () => {
    const latest = loadStoredMatch();
    return owner === getSessionUserId() && generation === searchGeneration
      && ['idle', 'selecting'].includes(useGameStore.getState().phase)
      && latest?.matchId === match.matchId && latest.userId === owner && latest.savedAt === match.savedAt;
  };
  try {
    const result = await nakama.rpc<{ accepted?: boolean; pending?: boolean; active?: boolean; result?: MatchEndData | null }>('get_match_result', { matchId: match.matchId });
    if (!current()) return { match: null, status: 'none' };
    if (result.accepted === true && result.pending === true) {
      if (isMatchEndData(result.result) && result.result.matchId === match.matchId) {
        watchPendingMatchResult(match.matchId, result.result.category || null, result.result.mode || 'ranked');
      }
      return { match, status: 'pending' };
    }
    const finished = result.accepted === true && result.pending === false;
    if (finished || (result.active === false && result.accepted === false)) {
      const pending = pendingMatchResults.get(match.matchId);
      if (finished && pending) finishPendingMatchResult(pending);
      clearStoredMatch();
      const state = useGameStore.getState();
      if (!state.matchId && (!state.lastMatchId || state.lastMatchId === match.matchId)) {
        useGameStore.setState({ lastMatchId: null, lastMatchToken: null, lastMatchMetadata: null,
          lastMatchUserId: null, leftIntentionally: true });
      }
      return { match: null, status: 'none', ...(finished && result.result ? { result: result.result } : {}) };
    }
    return { match, status: result.active === true ? 'active' : 'unknown' };
  } catch {
    return current() ? { match, status: 'unknown' } : { match: null, status: 'none' };
  }
}

const rematchWindowOpen = (state: GameState): boolean => state.phase === 'ended' && !!state.matchId && !state.isSpectator
  && state.matchMode !== 'practice' && !state.matchResult?.tournamentId && !!state.matchResult?.rematchAvailable
  && Number.isFinite(state.matchResult.rematchExpiresAt)
  && Date.now() - (state.serverTimeOffsetMs || 0) < state.matchResult.rematchExpiresAt!;



function queueForPlayedTopic(category: string, parent?: string | null, rating?: QueueRatingMode) {
  const topic = useCategoryStore.getState().categories?.find(item => item.id === category || item.databaseId === category);
  const parentId = topic ? topic.parentId : parent;
  const id = topic?.id || category;
  return {
    queueParentCategory: parentId || id,
    queueSubcategories: parentId && parentId !== id ? [id] : [],
    queueAllInCategory: !parentId || parentId === id,
    queueRatingMode: rating || topic?.effectiveRatingPolicy || null,
  };
}

// A late rejoin may get a durable result without a live roster or review.
// Show the final scores immediately and fetch the participant's own archive.
// Neither a late page nor a retry may update a later match.
async function restoreResultArchive(matchId: string, owner: string) {
  const generation = searchGeneration;
  const current = () => generation === searchGeneration && owner === getSessionUserId()
    && useGameStore.getState().matchId === matchId && useGameStore.getState().phase === 'ended';
  let offset = 0, attempts = 0;
  while (current()) {
    try {
      const page = await nakama.rpc<{
        matchId: string; questions: MatchReviewItem[]; nextOffset?: number | null;
        summary?: { opponentId?: string; opponentName?: string };
      }>('get_match_review', { matchId, offset, limit: 50 });
      if (!current() || page.matchId !== matchId || !Array.isArray(page.questions)) return;
      const { opponentId, opponentName } = page.summary || {};
      if (!offset && opponentId && opponentId !== owner && opponentName) {
        useGameStore.setState(state => ({ players: state.players.map(player => player.userId === opponentId
          ? { ...player, username: opponentName } : player) }));
      }
      useGameStore.getState().handleMatchReview({ matchId, userId: owner, questions: page.questions });
      if (page.nextOffset == null || !Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset || !page.questions.length) return;
      offset = page.nextOffset;
    } catch {
      // Archive publication can trail the result projection.
      if (!current() || attempts++ >= 2) return;
      await new Promise(resolve => setTimeout(resolve, 1500 * attempts));
    }
  }
}

let matchmakingTimers: Array<ReturnType<typeof setTimeout>> = [];

const clearMatchmakingTimers = () => {
  matchmakingTimers.forEach(clearTimeout);
  matchmakingTimers = [];
};

const requestTimeSyncSafe = () => {
  nakama.requestTimeSync().catch((error) => {
    console.warn('Time sync failed:', error);
  });
};

export type GamePhase =
  | 'idle'           // Not in queue or match
  | 'selecting'      // Selecting category
  | 'searching'      // In matchmaking queue
  | 'matched'        // Match found, joining
  | 'joining_rematch' // Direct rematch accepted; waiting for authoritative countdown
  | 'countdown'      // Match starting countdown
  | 'round_intro'    // Server-coordinated round slate
  | 'question'       // Reading, then answering a question
  | 'reveal'         // Answer revealed
  | 'ended'          // Match ended
  | 'error';         // Error state

export type QueueMode = 'ranked' | 'practice';

export interface Player {
  userId: string;
  username: string;
  mmr: number;
  rankTier: string;
  score: number;
  hasAnswered: boolean;
  connected: boolean;
  avatarUrl?: string;
  customCoverUrl?: string;
  countryCode?: string | null;
  isBot?: boolean;
}

export interface MmrChange {
  // Category MMR (for the specific category played)
  oldMmr: number;
  newMmr: number;
  change: number;
  // Global MMR (shown on global leaderboard)
  globalOldMmr?: number;
  globalNewMmr?: number;
  globalChange?: number;
  // Rank tier based on global MMR
  newRankTier: string;
}

export interface MatchResult {
  /** Completed before rejoining. Show facts without repeating the outcome cue. */
  recovered?: boolean;
  rankedAdmissionError?: { retryable: boolean };
  season?: SeasonMatchResult | null;
  outcome?: 'completed_win' | 'completed_loss' | 'completed_draw' | 'cancelled_void' | 'no_show' | 'result_pending';
  resultRevision?: number;
  ratingPending?: boolean;
  tournamentId?: string;
  rematchAvailable?: boolean;
  rematchExpiresAt?: number;
  winnerId: string | null;
  isDraw: boolean;
  finalScores: Record<string, number>;
  mmrChanges: Record<string, MmrChange>;
  playerStats: Record<string, {
    correctAnswers: number;
    totalAnswers: number;
    averageTime: number;
  }>;
  reason?: string;
  mode?: MatchMode;
  practiceSummary?: {
    session: {
      score: number;
      correctAnswers: number;
      totalQuestions: number;
      accuracy: number;
    };
    overall: {
      sessionsPlayed: number;
      averageAccuracy: number;
    };
    category: {
      categoryKey: string;
      bestScore: number;
      sessionsPlayed: number;
      averageAccuracy: number;
    };
  };
}

export type QuestionReviewItem = MatchReviewItem;

interface GameState {
  // Matchmaking state
  phase: GamePhase;
  queueParentCategory: string | null;
  queueSubcategories: string[]; // empty when all subcategories are allowed
  queueAllInCategory: boolean;
  queueMode: QueueMode;
  queueRatingMode: QueueRatingMode | null;
  searchRecoveryAttempts: number;
  matchmakingRequested: boolean;
  cancellationPending: boolean;
  searchStartTime: number | null;
  searchBroadenedToAllInCategory: boolean;
  matchmakerTicket: string | null;
  matchJoinInProgress: boolean;

  // Match state
  matchId: string | null;
  matchCategory: string | null; // Server-authoritative categoryKey used for questions/MMR
  matchMode: MatchMode | null;
  matchConduct: (MatchConductData & {receivedAt:number}) | null;
  leaveInProgress: boolean;
  handleMatchConduct: (data: MatchConductData) => void;
  matchRatingPolicy: MatchRatingPolicyData | null;
  matchSeason: SeasonMatchPublic | null;
  players: Player[];
  opponentId: string | null;
  countdown: number;
  countdownStartedAtMs: number | null;
  countdownEndsAtMs: number | null;
  roundIntro: RoundIntroData | null;
  mediaPreflight: MediaPreflightData | null;
  matchPacing: GameMatchPacing;
  isSpectator: boolean;

  // Question state
  currentQuestion: QuestionData | null;
  selectedAnswer: number | null;
  answerSubmitted: boolean;
  answerSentAtServerMs: number | null;
  questionTimeRemaining: number;
  questionStartServerMs: number | null;
  serverTimeOffsetMs: number | null;
  timeLimitMs: number;
  estimatedRttMs: number | null;

  // Reveal state
  lastReveal: AnswerRevealData | null;

  // Pending question (queued during reveal phase for smooth countdown transition)
  pendingQuestion: QuestionData | null;

  // Real-time opponent answer (for Beneficial Knowledge-style highlighting)
  opponentAnswerIndex: number | null;
  opponentAnswered: boolean;

  // Results state
  matchResult: MatchResult | null;
  questionHistory: QuestionReviewItem[];

  // Rematch state
  rematchRequested: boolean;
  opponentRematchRequested: boolean;
  rematchMatchId: string | null;
  rematchFailed: boolean;

  // Error state
  error: string | null;
  connectionState: ConnectionState;
  reconnectAttempt: number | null;
  reconnectMax: number | null;
  lastDisconnectAt: number | null;
  lastMatchId: string | null;
  lastMatchToken: string | null;
  lastMatchMetadata: Record<string, unknown> | null;
  lastMatchUserId: string | null;
  leftIntentionally: boolean;
  manualReconnectInProgress: boolean;
  manualReconnectError: string | null;
  lastManualReconnectAt: number | null;
  leavePromptOpen: boolean;

  // Actions
  selectCategory: (parentCategory: string, subcategories?: string[] | null, allInCategory?: boolean, ratingMode?: QueueRatingMode | null) => void;
  setQueueMode: (mode: QueueMode) => void;
  startSearching: () => Promise<void>;
  startPractice: () => Promise<void>;
  startBotFromSearch: () => Promise<void>;
  cancelSearching: () => Promise<void>;
  joinDirectMatch: (matchId: string, token?: string, options?: { spectator?: boolean; tournamentId?: string }) => Promise<void>;
  submitAnswer: (answerIndex: number) => Promise<void>;
  playAgain: () => void;
  returnToHome: () => void;
  openLeavePrompt: () => void;
  closeLeavePrompt: () => void;
  confirmLeaveMatch: () => void;
  resetGame: () => void;
  manualReconnect: () => Promise<void>;
  autoRejoinMatch: () => Promise<void>;
  registerMatchCallbacks: () => void;
  requestRematch: () => Promise<void>;
  joinRematch: () => Promise<void>;
  consumePendingQuestion: () => void;
  _processQuestion: (data: QuestionData) => void;

  // Internal handlers (called by nakama event listeners)
  handleMatchFound: (data: MatchmakerMatched) => Promise<void>;
  handlePlayersJoined: (data: { season?: SeasonMatchPublic | null; mode?: MatchMode; ratingPolicy?: MatchRatingPolicyData | null; category?: string; parentCategory?: string | null; players: Array<{ userId?: string; oderId?: string; username: string; mmr: number; rankTier: string; connected?: boolean; avatarUrl?: string; customCoverUrl?: string; countryCode?: string | null; isBot?: boolean }> }) => void;
  handleCountdown: (data: MatchCountdownData) => void;
  handleQuestion: (data: QuestionData) => void;
  handleRoundIntro: (data: RoundIntroData) => void;
  handleMediaPreflight: (data: MediaPreflightData) => Promise<void>;
  handlePlayerLeft: (data: { userId: string }) => void;
  handleOpponentAnswered: (data: { userId: string; questionNumber?: number }) => void;
  handleReveal: (data: AnswerRevealData) => void;
  handleMatchReview: (data: MatchReviewData) => void;
  handleMatchEnd: (data: MatchEndData, recovered?: boolean) => void;
  handleDisconnect: () => void;
  handleReconnecting: (attempt: number, maxAttempts: number) => void;
  handleReconnected: () => void;
  handleReconnectFailed: () => void;
  handleTimeSync: (data: { clientTimeMs: number; serverReceiveTimeMs: number; serverSendTimeMs: number }) => void;
  handleError: (error: Error) => void;
  handleRematchRequested: (data: { requesterId: string; requesterUsername: string }) => void;
  handleRematchMatchCreated: (data: { matchId: string; category: string }) => void;
  handleRematchFailed: (data: { error?: string; reason?: string }) => void;
}

export const useGameStore = create<GameState>((set, get) => ({
  // Initial state
  phase: 'idle',
  queueParentCategory: null,
  queueSubcategories: [],
  queueAllInCategory: true,
  queueMode: 'ranked',
  queueRatingMode: null,
  searchRecoveryAttempts: 0,
  matchmakingRequested: false,
  cancellationPending: false,
  searchStartTime: null,
  searchBroadenedToAllInCategory: false,
  matchmakerTicket: null,
  matchJoinInProgress: false,

  matchId: null,
  matchCategory: null, matchRatingPolicy: null, matchSeason: null,
  matchMode: null,
  matchConduct: null,
  leaveInProgress: false,
  players: [],
  opponentId: null,
  countdown: 3,
  matchPacing: DEFAULT_MATCH_PACING,
  isSpectator: false,

  currentQuestion: null,
  roundIntro: null,
  mediaPreflight: null,
  countdownStartedAtMs: null,
  countdownEndsAtMs: null,
  selectedAnswer: null,
  answerSubmitted: false,
  answerSentAtServerMs: null,
  questionTimeRemaining: 15,
  questionStartServerMs: null,
  serverTimeOffsetMs: null,
  timeLimitMs: 15000,
  estimatedRttMs: null,

  lastReveal: null,
  pendingQuestion: null,
  opponentAnswerIndex: null,
  opponentAnswered: false,
  matchResult: null,
  questionHistory: [],
  rematchRequested: false,
  opponentRematchRequested: false,
  rematchMatchId: null,
  rematchFailed: false,
  error: null,
  connectionState: 'disconnected',
  reconnectAttempt: null,
  reconnectMax: null,
  lastDisconnectAt: null,
  lastMatchId: storedMatch?.matchId || null,
  lastMatchToken: storedMatch?.token || null,
  lastMatchMetadata: storedMatch?.metadata || null,
  lastMatchUserId: storedMatch?.userId || null,
  leftIntentionally: false,
  manualReconnectInProgress: false,
  manualReconnectError: null,
  lastManualReconnectAt: null,
  leavePromptOpen: false,

  // Actions
  selectCategory: (parentCategory: string, subcategories?: string[] | null, allInCategory?: boolean, ratingMode?: QueueRatingMode | null) => {
    const normalizedSubcategories = Array.from(
      new Set(
        (subcategories || [])
          .map((sub) => (typeof sub === 'string' ? sub.trim() : ''))
          .filter((sub) => sub.length > 0)
      )
    );
    const useAllInCategory = allInCategory === true || normalizedSubcategories.length === 0;
    set({
      queueParentCategory: parentCategory,
      queueSubcategories: useAllInCategory ? [] : normalizedSubcategories,
      queueAllInCategory: useAllInCategory,
      queueRatingMode: ratingMode || null,
      matchmakingRequested: false,
      searchBroadenedToAllInCategory: false,
      phase: 'selecting',
      matchCategory: null, matchRatingPolicy: null, matchSeason: null,
      matchPacing: DEFAULT_MATCH_PACING,
      error: null,
    });
  },

  setQueueMode: (mode: QueueMode) => {
    set({ queueMode: mode });
  },

  registerMatchCallbacks: () => {
    const state = get();
    nakama.setMatchEventCallbacks({
      onMatchmakerMatched: state.handleMatchFound,
      onPlayerJoined: state.handlePlayersJoined,
      onMatchStarting: state.handleCountdown,
      onPlayerLeft: state.handlePlayerLeft,
      onMatchConduct: state.handleMatchConduct,
      onQuestion: state.handleQuestion,
      onRoundIntro: state.handleRoundIntro,
      onMediaPreflight: (data) => { void state.handleMediaPreflight(data); },
      onOpponentAnswered: state.handleOpponentAnswered,
      onAnswerReveal: state.handleReveal,
      onMatchEnd: state.handleMatchEnd,
      onMatchReview: state.handleMatchReview,
      onTimeSync: state.handleTimeSync,
      onRematchRequested: state.handleRematchRequested,
      onRematchMatchCreated: state.handleRematchMatchCreated,
      onRematchFailed: state.handleRematchFailed,
      onDisconnect: state.handleDisconnect,
      onReconnecting: state.handleReconnecting,
      onReconnected: state.handleReconnected,
      onReconnectFailed: state.handleReconnectFailed,
      onError: state.handleError,
    });
  },

  startSearching: async () => {
    gameSounds.prepareMatch();
    const generation = ++searchGeneration;
    const owner = getSessionUserId();
    const isCurrent = () => generation === searchGeneration && owner === getSessionUserId();
    const state = get();
    const queueParentCategory = state.queueParentCategory;
    let queueSubcategories = state.queueSubcategories.slice();
    const queueAllInCategory = state.queueAllInCategory;

    if (!queueParentCategory) {
      set({ error: 'Please select a category first', phase: 'error' });
      return;
    }

    clearMatchmakingTimers();
    get().registerMatchCallbacks();
    // Acknowledge the tap before catalogue or connection work; cancellation
    // still invalidates this generation before it can submit a search.
    set({
      phase: 'searching',
      queueParentCategory,
      queueSubcategories,
      queueAllInCategory,
      queueMode: 'ranked',
      players: [],
      opponentId: null,
      matchmakingRequested: true,
      cancellationPending: false,
      searchStartTime: Date.now(),
      searchBroadenedToAllInCategory: false,
      matchmakerTicket: null,
      matchJoinInProgress: false,
      error: null,
      leftIntentionally: false,
      lastDisconnectAt: null,
      manualReconnectError: null,
      leavePromptOpen: false,
      isSpectator: false,
      lastMatchMetadata: null,
      matchCategory: null, matchRatingPolicy: null, matchSeason: null,
      matchPacing: DEFAULT_MATCH_PACING,
      matchMode: 'ranked',
    });

    try {
      // Reuse loaded choices while refreshing in the background. The server
      // authoritatively validates availability and rating scope on admission.
      try {
        const catalogue = useCategoryStore.getState();
        const refresh = catalogue.fetchCategories();
        if (catalogue.categories.length === 0) await refresh;
        else void refresh.catch(() => {});
      } catch {
        // Continue with cached categories if refresh fails.
      }

      if (!isCurrent()) return;
      const availableCategories = useCategoryStore.getState().categories;
      if (availableCategories.length === 0) {
        set({
          phase: 'error',
          error: 'No active categories available. Please create categories in admin panel.',
          matchmakingRequested: false,
          matchJoinInProgress: false,
        });
        return;
      }

      const validParent = availableCategories.some((category) => category.id === queueParentCategory && category.parentId == null);
      if (!validParent) {
        set({
          phase: 'error',
          error: 'Selected category is no longer available. Please choose a category again.',
          matchmakingRequested: false,
          matchJoinInProgress: false,
        });
        return;
      }

      if (!queueAllInCategory) {
        const validSubcategories = queueSubcategories.filter((subId) => (
          availableCategories.some((category) => category.id === subId && category.parentId === queueParentCategory)
        ));
        if (validSubcategories.length !== queueSubcategories.length || validSubcategories.length === 0) {
          set({ phase: 'error', error: 'Selected topic is no longer available. Please choose again.',
            matchmakingRequested: false, matchJoinInProgress: false });
          return;
        }
        queueSubcategories = validSubcategories;
      }

      // Make sure socket is connected
      if (!nakama.getSocket() || nakama.getConnectionState() !== 'connected') {
        await nakama.connect();
      }
      if (!isCurrent()) return;
      set({ connectionState: nakama.getConnectionState() });

      const started = await nakama.beginMatchmaking(queueParentCategory, queueSubcategories,
        queueAllInCategory, state.queueRatingMode);
      if (!isCurrent()) return;
      if (started.matchId) {
        await get().handleMatchFound({ matchId: started.matchId, token: '', users: [] });
        return;
      }
      set({ searchStartTime: started.startedAt || Date.now(), queueRatingMode: started.mode || state.queueRatingMode,
        searchRecoveryAttempts: 0 });
      const renew = async (): Promise<void> => {
        if (!isCurrent() || get().phase !== 'searching' || !get().matchmakingRequested) return;
        try {
          const ticket = await nakama.findMatch(queueParentCategory, undefined, undefined, undefined,
            queueSubcategories, queueAllInCategory);
          if (!isCurrent() || get().phase !== 'searching' || !get().matchmakingRequested) return;
          set({ matchmakerTicket: ticket.ticket });
          const elapsed = Date.now() - (get().searchStartTime || Date.now());
          const delay = elapsed < 15000 ? 15000 - elapsed : elapsed < 30000 ? 30000 - elapsed : 20000;
          matchmakingTimers.push(setTimeout(() => void renew(), Math.max(100, delay)));
        } catch (error) {
          if (!isCurrent() || get().phase !== 'searching') return;
          clearMatchmakingTimers();
          // A callback may have committed a match while a replacement was in
          // flight. Cancellation returns that match so it can be recovered.
          try {
            const cancelled = await nakama.cancelMatchmaking();
            if (!isCurrent()) return;
            if (cancelled?.matchId) {
              await get().handleMatchFound({ matchId: cancelled.matchId, token: '', users: [] });
              return;
            }
          } catch { /* Preserve a visible retry path when the connection failed. */ }
          if (isCurrent()) set({ phase: 'error', error: error instanceof Error ? error.message : 'Search disconnected. Please try again.',
            matchmakingRequested: false, matchmakerTicket: null, matchJoinInProgress: false });
        }
      };
      await renew();
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error starting matchmaking:', error);
      clearMatchmakingTimers();
      set({
        phase: 'error',
        error: error instanceof Error ? error.message : 'Failed to start matchmaking',
        matchJoinInProgress: false,
        matchmakingRequested: false,
      });
    }
  },

  startBotFromSearch: async () => {
    const state = get();
    if (state.phase !== 'searching' || state.matchJoinInProgress || !state.queueParentCategory) return;
    const generation = ++searchGeneration, owner = getSessionUserId();
    const isCurrent = () => generation === searchGeneration && owner === getSessionUserId();
    const startupOperationId = newStartupOperationId();
    let startupMatchId: string | undefined;
    clearMatchmakingTimers();
    set({ matchJoinInProgress: true, matchmakingRequested: false });
    try {
      const cancelled = await nakama.cancelMatchmaking();
      if (!isCurrent()) return;
      if (cancelled?.matchId) {
        set({ matchmakingRequested: true, matchJoinInProgress: false });
        await get().handleMatchFound({ matchId: cancelled.matchId, token: '', users: [] });
        return;
      }
      if (!nakama.getSocket() || nakama.getConnectionState() !== 'connected') await nakama.connect();
      if (!isCurrent()) return;
      const matchId = await nakama.startBotMatch(state.queueParentCategory, state.queueSubcategories,
        state.queueAllInCategory, startupOperationId);
      startupMatchId = matchId;
      if (!isCurrent()) { abandonStartup(owner, startupOperationId, matchId); return; }
      set({ phase: 'matched', matchMode: 'bot', matchRatingPolicy: null, matchSeason: null, matchmakerTicket: null,
        lastMatchId: matchId, lastMatchToken: null, lastMatchMetadata: null, lastMatchUserId: owner,
        leftIntentionally: false, manualReconnectError: null, lastDisconnectAt: null, leavePromptOpen: false, isSpectator: false });
      await nakama.joinMatch(matchId);
      if (!isCurrent()) { abandonStartup(owner, startupOperationId, matchId); return; }
      set({ matchId, matchJoinInProgress: false });
      saveStoredMatch(matchId);
      requestTimeSyncSafe();
    } catch (error) {
      if (startupMatchId) abandonStartup(owner, startupOperationId, startupMatchId);
      if (isCurrent()) set({ phase: 'error', error: error instanceof Error ? error.message : 'Could not start bot game',
        matchJoinInProgress: false, matchmakingRequested: false });
    }
  },

  startPractice: async () => {
    gameSounds.prepareMatch();
    if (get().matchJoinInProgress) return;
    const generation = ++searchGeneration;
    const owner = getSessionUserId();
    const isCurrent = () => generation === searchGeneration && owner === getSessionUserId();
    const startupOperationId = newStartupOperationId();
    let startupMatchId: string | undefined;
    const state = get();
    const queueParentCategory = state.queueParentCategory;
    let queueSubcategories = state.queueSubcategories.slice();
    const queueAllInCategory = state.queueAllInCategory;

    if (!queueParentCategory) {
      set({ error: 'Please select a category first', phase: 'error' });
      return;
    }

    // Claim the transition before the first await so repeated taps cannot create
    // two solo-start intents or race an old search renewal.
    clearMatchmakingTimers();
    set({ matchJoinInProgress: true, matchmakingRequested: false });

    try {
      try {
        const catalogue = useCategoryStore.getState();
        const refresh = catalogue.fetchCategories();
        if (catalogue.categories.length === 0) await refresh;
        else void refresh.catch(() => {});
      } catch {
        // Continue with cached categories if refresh fails.
      }

      if (!isCurrent()) return;
      const availableCategories = useCategoryStore.getState().categories;
      if (availableCategories.length === 0) {
        set({
          phase: 'error',
          error: 'No active categories available. Please create categories in admin panel.',
          matchmakingRequested: false,
          matchJoinInProgress: false,
        });
        return;
      }

      const validParent = availableCategories.some((category) => category.id === queueParentCategory && category.parentId == null);
      if (!validParent) {
        set({
          phase: 'error',
          error: 'Selected category is no longer available. Please choose a category again.',
          matchmakingRequested: false,
          matchJoinInProgress: false,
        });
        return;
      }

      if (!queueAllInCategory) {
        const validSubcategories = queueSubcategories.filter((subId) => (
          availableCategories.some((category) => category.id === subId && category.parentId === queueParentCategory)
        ));
        if (validSubcategories.length !== queueSubcategories.length || validSubcategories.length === 0) {
          set({ phase: 'error', error: 'Selected topic is no longer available. Please choose again.',
            matchmakingRequested: false, matchJoinInProgress: false });
          return;
        }
        queueSubcategories = validSubcategories;
      }

      clearMatchmakingTimers();
      const cancelled = await nakama.cancelMatchmaking();
      if (!isCurrent()) return;
      if (cancelled?.matchId) {
        set({ matchJoinInProgress: false });
        await get().joinDirectMatch(cancelled.matchId); return;
      }

      if (!nakama.getSocket() || nakama.getConnectionState() !== 'connected') {
        await nakama.connect();
      }
      if (!isCurrent()) return;
      set({ connectionState: nakama.getConnectionState() });

      get().registerMatchCallbacks();

      set({
        phase: 'matched',
        queueParentCategory,
        queueSubcategories,
        queueAllInCategory,
        queueMode: 'practice',
        players: [],
        opponentId: null,
        matchmakingRequested: false,
        matchmakerTicket: null,
        searchStartTime: null,
        searchBroadenedToAllInCategory: false,
        matchJoinInProgress: true,
        error: null,
        leftIntentionally: false,
        lastDisconnectAt: null,
        manualReconnectError: null,
        leavePromptOpen: false,
        isSpectator: false,
        lastMatchMetadata: null,
        matchCategory: null, matchRatingPolicy: null, matchSeason: null,
        matchPacing: DEFAULT_MATCH_PACING,
        matchMode: 'practice',
      });

      const matchId = await nakama.startPracticeMatch(queueParentCategory, queueSubcategories, queueAllInCategory, startupOperationId);
      startupMatchId = matchId;
      if (!isCurrent()) { abandonStartup(owner, startupOperationId, matchId); return; }
      set({
        lastMatchId: matchId,
        lastMatchToken: null,
        lastMatchMetadata: null,
        lastMatchUserId: getSessionUserId(),
        leftIntentionally: false,
        manualReconnectError: null,
        lastDisconnectAt: null,
        leavePromptOpen: false,
        isSpectator: false,
      });

      await nakama.joinMatch(matchId);
      if (!isCurrent()) { abandonStartup(owner, startupOperationId, matchId); return; }
      set({ matchId, matchJoinInProgress: false });
      saveStoredMatch(matchId, null, null);
      requestTimeSyncSafe();
    } catch (error) {
      if (startupMatchId) abandonStartup(owner, startupOperationId, startupMatchId);
      if (!isCurrent()) return;
      console.error('Error starting practice match:', error);
      clearStoredMatch();
      set({
        phase: 'error',
        error: error instanceof Error ? error.message : 'Failed to start practice match',
        matchJoinInProgress: false,
        matchmakingRequested: false,
      });
    }
  },

  cancelSearching: async () => {
    if (get().phase !== 'searching' && !(get().phase === 'error' && get().cancellationPending)) return;
    const generation = ++searchGeneration;
    set({ matchmakingRequested: false, cancellationPending: true });
    try {
      clearMatchmakingTimers();
      const cancelled = await nakama.cancelMatchmaking();
      if (generation !== searchGeneration) return;
      if (cancelled?.matchId) { await get().joinDirectMatch(cancelled.matchId); return; }
      set({
        phase: 'idle',
        matchmakingRequested: false,
        cancellationPending: false,
        error: null,
        searchStartTime: null,
        searchBroadenedToAllInCategory: false,
        matchmakerTicket: null,
        matchCategory: null, matchRatingPolicy: null, matchSeason: null,
        matchId: null,
        matchMode: null,
        matchConduct: null,
        leaveInProgress: false,
        matchPacing: DEFAULT_MATCH_PACING,
        players: [],
        opponentId: null,
        matchJoinInProgress: false,
        leftIntentionally: true,
        lastMatchId: null,
        lastMatchToken: null,
        lastMatchMetadata: null,
        lastMatchUserId: null,
        isSpectator: false,
        lastDisconnectAt: null,
        manualReconnectError: null,
        manualReconnectInProgress: false,
        lastManualReconnectAt: null,
        leavePromptOpen: false,
      });
    } catch (error) {
      if (generation === searchGeneration) set({ phase: 'error', matchmakingRequested: false, matchJoinInProgress: false, error: error instanceof Error ? error.message : 'Cancellation failed. Reconnect and try again.' });
      console.error('Error cancelling matchmaking:', error);
    }
  },

  joinDirectMatch: async (matchId: string, token?: string, options?: { spectator?: boolean; tournamentId?: string }) => {
    gameSounds.prepareMatch();
    const state = get();
    if (state.matchJoinInProgress) {
      return;
    }
    if (state.matchId === matchId && nakama.getCurrentMatchId() === matchId && nakama.getConnectionState() === 'connected') {
      if (state.isSpectator && options?.spectator !== true) {
        set({
          isSpectator: false,
          lastMatchMetadata: null,
        });
        saveStoredMatch(matchId, token || state.lastMatchToken || null, null);
      }
      return;
    }

    const generation = ++searchGeneration;
    const owner = getSessionUserId();
    const isCurrent = () => generation === searchGeneration && owner === getSessionUserId();

    const isSpectatorJoin = options?.spectator === true;
    const metadata = {
      ...(isSpectatorJoin ? { role: 'spectator' } : {}),
      ...(options?.tournamentId ? { tournamentId: options.tournamentId } : {}),
    };
    // Keep a resumable identity even if opening the socket fails before joining.
    saveStoredMatch(matchId, token || null, metadata);
    set({ matchJoinInProgress: true, lastMatchId: matchId, lastMatchToken: token || null,
      cancellationPending: false,
      lastMatchMetadata: metadata, lastMatchUserId: owner, leftIntentionally: false,
      isSpectator: isSpectatorJoin });

    try {
      // Make sure socket is connected (reconnect if needed)
      if (!nakama.getSocket() || nakama.getConnectionState() !== 'connected') {
        await nakama.connect();
      }
      if (!isCurrent()) return;
      set({ connectionState: nakama.getConnectionState() });

      // Set up event callbacks
      get().registerMatchCallbacks();

      set({
        phase: 'matched',
        matchmakingRequested: false,
        matchmakerTicket: null,
        matchJoinInProgress: true,
        lastMatchId: matchId,
        lastMatchToken: token || null,
        lastMatchMetadata: metadata || null,
        lastMatchUserId: getSessionUserId(),
        leftIntentionally: false,
        lastDisconnectAt: null,
        manualReconnectError: null,
        leavePromptOpen: false,
        isSpectator: isSpectatorJoin,
        queueMode: 'ranked',
        matchMode: 'ranked',
      });

      await nakama.joinMatch(matchId, token, metadata);
      if (!isCurrent()) return;
      set({
        matchId,
        matchJoinInProgress: false,
        lastMatchId: matchId,
        lastMatchToken: token || null,
        lastMatchMetadata: metadata || null,
        lastMatchUserId: getSessionUserId(),
        leftIntentionally: false,
        manualReconnectError: null,
        lastDisconnectAt: null,
        leavePromptOpen: false,
        isSpectator: isSpectatorJoin,
      });
      saveStoredMatch(matchId, token || null, metadata || null);
      requestTimeSyncSafe();
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error joining match:', error);
      let resultChecked = false;
      try {
        const completed = await nakama.rpc<{ accepted?: boolean; pending?: boolean; result: MatchEndData | null }>('get_match_result', { matchId });
        if (!isCurrent()) return;
        resultChecked = completed.accepted === false;
        if (completed.result) {
          set({ matchId, matchJoinInProgress: false });
          get().handleMatchEnd(completed.result, true);
          return;
        }
        if (completed.accepted && completed.pending) {
          set({ phase: 'matched', matchId, matchJoinInProgress: false,
            manualReconnectError: 'Your match result is being finalized. It will appear here shortly.' });
          setTimeout(() => {
            if (isCurrent() && !get().leftIntentionally) void get().joinDirectMatch(matchId, token, options).catch(() => {});
          }, 3000);
          return;
        }
      } catch { /* Keep the resume record when result recovery is temporarily unavailable. */ }
      if (!isCurrent()) return;
      const terminal = resultChecked && isTerminalReconnectError(error);
      if (terminal) clearStoredMatch();
      set({
        phase: 'error',
        error: matchErrorMessage(error),
        matchJoinInProgress: false,
        lastDisconnectAt: Date.now(),
        ...(terminal ? { lastMatchId: null, lastMatchToken: null, lastMatchMetadata: null,
          lastMatchUserId: null, matchId: null, leftIntentionally: true } : {}),
      });
      throw error;
    }
  },

  submitAnswer: async (answerIndex: number) => {
    const state = get();
    const { answerSubmitted, phase, currentQuestion, isSpectator } = state;

    // Prevent double submission with synchronous check
    if (isSpectator) return;
    if (answerSubmitted || phase !== 'question' || !currentQuestion || state.connectionState !== 'connected') return;

    const answerStart = currentQuestion.answersOpenAtMs ?? currentQuestion.questionStartTimeMs;
    const serverNow = Date.now() - (state.serverTimeOffsetMs || 0);
    if (currentQuestion.answersAvailable === false || (Number.isFinite(answerStart) && serverNow < answerStart)) return;
    const answerDeadline = currentQuestion.answerDeadlineMs ?? (answerStart + state.timeLimitMs);
    if (Number.isFinite(answerDeadline) && serverNow >= answerDeadline) return;
    const optionsCount = currentQuestion?.question.options?.length || 0;
    if (answerIndex < 0 || answerIndex >= optionsCount) {
      console.warn('Invalid answer index:', answerIndex);
      set({ error: 'Invalid answer selection' });
      return;
    }

    // Immediately lock to prevent race condition from rapid taps
    // Set selectedAnswer first for immediate visual feedback
    set({ selectedAnswer: answerIndex, answerSubmitted: true,
      answerSentAtServerMs: Date.now() - (state.serverTimeOffsetMs || 0), error: null });
    try {
      // Start transport in the tap handler. Optional feedback must never hold up
      // a time-sensitive answer, nor turn an audio/haptic failure into a retry.
      const submission = nakama.submitAnswer(answerIndex, currentQuestion.questionNumber, currentQuestion.question.id);
      try { gameSounds.onAnswerSelect(); } catch { /* Feedback is best-effort. */ }
      await submission;
    } catch (error) {
      console.error('Error submitting answer:', error);
      const latest = get();
      if (latest.matchId !== state.matchId || latest.phase !== 'question' ||
          latest.currentQuestion?.questionNumber !== currentQuestion.questionNumber ||
          latest.currentQuestion?.question.id !== currentQuestion.question.id) return;
      // Only unlock the question whose submission failed.
      set({
        answerSubmitted: false,
        answerSentAtServerMs: null,
        error: 'Failed to submit answer. Tap again to retry.'
      });
      try { gameSounds.onError(); } catch { /* Optional retry feedback. */ }
    }
  },

  playAgain: () => {
    const { queueParentCategory, queueMode } = get();
    set({
      phase: 'selecting',
      matchmakingRequested: false,
      matchId: null,
      matchCategory: null, matchRatingPolicy: null, matchSeason: null,
      matchMode: null,
      matchConduct: null,
      leaveInProgress: false,
      matchPacing: DEFAULT_MATCH_PACING,
      players: [],
      opponentId: null,
      countdown: 3,
      currentQuestion: null,
      roundIntro: null,
      mediaPreflight: null,
      countdownStartedAtMs: null,
      countdownEndsAtMs: null,
      selectedAnswer: null,
      answerSubmitted: false,
      questionTimeRemaining: 15,
      questionStartServerMs: null,
      serverTimeOffsetMs: null,
      timeLimitMs: 15000,
      estimatedRttMs: null,
      lastReveal: null,
      pendingQuestion: null,
      opponentAnswerIndex: null,
      opponentAnswered: false,
      matchResult: null,
      questionHistory: [],
      rematchRequested: false,
      opponentRematchRequested: false,
      rematchMatchId: null,
      rematchFailed: false,
      error: null,
      connectionState: nakama.getConnectionState(),
      reconnectAttempt: null,
      reconnectMax: null,
      matchJoinInProgress: false,
      leavePromptOpen: false,
      isSpectator: false,
      lastMatchMetadata: null,
    });
    // Keep queued selection so user can quickly queue again
    if (queueParentCategory) {
      if (queueMode === 'practice') {
        void get().startPractice();
      } else {
        void get().startSearching();
      }
    }
  },

  returnToHome: () => {
    const generation = ++searchGeneration, owner = getSessionUserId();
    clearMatchmakingTimers();
    nakama.clearMatchEventCallbacks();
    void nakama.leaveMatch();
    clearStoredMatch();
    void nakama.cancelMatchmaking().then(result => {
      if (result?.matchId && generation === searchGeneration && owner === getSessionUserId() && get().phase === 'idle') {
        saveStoredMatch(result.matchId); set({ lastMatchId: result.matchId, lastMatchUserId: owner, leftIntentionally: false });
      }
    }).catch(error => console.warn('Search cleanup can be retried:', error));
    set({
      phase: 'idle',
      matchmakingRequested: false,
      cancellationPending: false,
      matchCategory: null, matchRatingPolicy: null, matchSeason: null,
      searchStartTime: null,
      searchBroadenedToAllInCategory: false,
      matchmakerTicket: null,
      matchId: null,
      players: [],
      matchMode: null,
      matchConduct: null,
      leaveInProgress: false,
      matchPacing: DEFAULT_MATCH_PACING,
      opponentId: null,
      countdown: 3,
      currentQuestion: null,
      roundIntro: null,
      mediaPreflight: null,
      countdownStartedAtMs: null,
      countdownEndsAtMs: null,
      selectedAnswer: null,
      answerSubmitted: false,
      questionTimeRemaining: 15,
      questionStartServerMs: null,
      serverTimeOffsetMs: null,
      timeLimitMs: 15000,
      estimatedRttMs: null,
      lastReveal: null,
      pendingQuestion: null,
      opponentAnswerIndex: null,
      opponentAnswered: false,
      matchResult: null,
      questionHistory: [],
      rematchRequested: false,
      opponentRematchRequested: false,
      rematchFailed: false,
      rematchMatchId: null,
      error: null,
      connectionState: nakama.getConnectionState(),
      reconnectAttempt: null,
      reconnectMax: null,
      matchJoinInProgress: false,
      leftIntentionally: true,
      lastMatchId: null,
      lastMatchToken: null,
      lastMatchMetadata: null,
      lastMatchUserId: null,
      isSpectator: false,
      lastDisconnectAt: null,
      manualReconnectError: null,
      manualReconnectInProgress: false,
      lastManualReconnectAt: null,
      leavePromptOpen: false,
    });
  },

  openLeavePrompt: () => {
    set({ leavePromptOpen: true, manualReconnectError: null });
  },

  closeLeavePrompt: () => {
    set({ leavePromptOpen: false, manualReconnectError: null });
  },

  confirmLeaveMatch: () => {
    const { matchId, lastMatchId, isSpectator, leaveInProgress, matchCategory, matchMode } = get();
    if (leaveInProgress) return;
    const ownedMatch = matchId || lastMatchId;
    if (isSpectator || !ownedMatch) { clearStoredMatch(); get().returnToHome(); return; }
    const owner = getSessionUserId();
    const operation: LeaveOperation = { matchId: ownedMatch, owner, result: null, complete: () => {
      if (!current()) return;
      leaveOperation = null;
      suppressTournamentRejoinPrompt(ownedMatch);
      refreshMatchRatings(matchCategory, matchMode, isSpectator);
      get().returnToHome();
    } };
    const current = () => leaveOperation === operation && owner === getSessionUserId()
      && (get().matchId === ownedMatch || get().lastMatchId === ownedMatch);
    leaveOperation = operation;
    set({leaveInProgress:true, manualReconnectError:null});
    // Either the HTTP acknowledgement or a final server result can confirm
    // completion. An outbound request or provisional result cannot.
    void nakama.surrender(ownedMatch).then(operation.complete).catch(() => {
      if (!current()) return;
      leaveOperation = null;
      set({leaveInProgress:false});
      if (operation.result) {
        // The match ended while the request failed. Keep its result/recovery
        // visible instead of reopening an obsolete in-game surrender dialog.
        get().handleMatchEnd(operation.result);
      } else {
        set({leavePromptOpen:true, leftIntentionally:false, manualReconnectError:'rankedConduct.leaveFailed'});
      }
    }).finally(() => {
      if (leaveOperation !== operation) return;
      if (current()) set({leaveInProgress:false});
      leaveOperation = null;
    });
  },

  resetGame: () => {
    const generation = ++searchGeneration, owner = getSessionUserId();
    clearMatchmakingTimers();
    nakama.clearMatchEventCallbacks();
    void nakama.leaveMatch();
    clearStoredMatch();
    void nakama.cancelMatchmaking().then(result => {
      if (result?.matchId && generation === searchGeneration && owner === getSessionUserId() && get().phase === 'idle') { saveStoredMatch(result.matchId); set({ lastMatchId: result.matchId, lastMatchUserId: owner, leftIntentionally: false }); }
    }).catch(error => console.warn('Search cleanup will expire:', error));
    set({
      phase: 'idle',
      queueParentCategory: null,
      queueRatingMode: null,
      searchRecoveryAttempts: 0,
      queueSubcategories: [],
      queueAllInCategory: true,
      queueMode: 'ranked',
      matchmakingRequested: false,
      cancellationPending: false,
      searchStartTime: null,
      searchBroadenedToAllInCategory: false,
      matchmakerTicket: null,
      matchId: null,
      matchCategory: null, matchRatingPolicy: null, matchSeason: null,
      matchMode: null,
      matchConduct: null,
      leaveInProgress: false,
      matchPacing: DEFAULT_MATCH_PACING,
      players: [],
      opponentId: null,
      countdown: 3,
      currentQuestion: null,
      roundIntro: null,
      mediaPreflight: null,
      countdownStartedAtMs: null,
      countdownEndsAtMs: null,
      selectedAnswer: null,
      answerSubmitted: false,
      questionTimeRemaining: 15,
      questionStartServerMs: null,
      serverTimeOffsetMs: null,
      timeLimitMs: 15000,
      estimatedRttMs: null,
      lastReveal: null,
      pendingQuestion: null,
      opponentAnswerIndex: null,
      opponentAnswered: false,
      matchResult: null,
      questionHistory: [],
      rematchRequested: false,
      opponentRematchRequested: false,
      rematchMatchId: null,
      rematchFailed: false,
      error: null,
      connectionState: nakama.getConnectionState(),
      reconnectAttempt: null,
      reconnectMax: null,
      matchJoinInProgress: false,
      leftIntentionally: true,
      lastMatchId: null,
      lastMatchToken: null,
      lastMatchMetadata: null,
      lastMatchUserId: null,
      isSpectator: false,
      lastDisconnectAt: null,
      manualReconnectError: null,
      manualReconnectInProgress: false,
      lastManualReconnectAt: null,
      leavePromptOpen: false,
    });
  },

  autoRejoinMatch: async () => {
    const state = get();
    if (state.matchJoinInProgress || state.manualReconnectInProgress) return;
    const matchId = state.matchId || state.lastMatchId;
    if (!matchId) return;
    if (state.leftIntentionally) return;
    if (!nakama.getSession()) {
      set({ manualReconnectError: 'Session expired. Please reopen the app.' });
      return;
    }
    const sessionUserId = getSessionUserId();
    const generation = searchGeneration;
    const isCurrent = () => generation === searchGeneration && sessionUserId === getSessionUserId();
    if (sessionUserId && state.lastMatchUserId !== sessionUserId) {
      clearStoredMatch();
      set({
        lastMatchId: null,
        lastMatchToken: null,
        lastMatchMetadata: null,
        lastMatchUserId: null,
        leftIntentionally: true,
        manualReconnectError: 'Stored match belongs to another account.',
      });
      return;
    }

    const currentMatchId = nakama.getCurrentMatchId();
    if (currentMatchId === matchId && nakama.getSocket() && nakama.getConnectionState() === 'connected') {
      set({
        matchId,
        lastMatchId: matchId,
        lastMatchUserId: sessionUserId,
        matchJoinInProgress: false,
        manualReconnectError: null,
        connectionState: nakama.getConnectionState(),
        leftIntentionally: false,
        lastDisconnectAt: null,
        leavePromptOpen: false,
      });
      requestTimeSyncSafe();
      return;
    }

    set({
      matchJoinInProgress: true,
      manualReconnectError: null,
      connectionState: nakama.getConnectionState(),
    });

    try {
      if (!nakama.getSocket() || nakama.getConnectionState() !== 'connected') {
        await nakama.connect();
        if (!isCurrent()) return;
      }
    } catch (error) {
      if (!isCurrent()) return;
      set({
        matchJoinInProgress: false,
        connectionState: 'disconnected',
        manualReconnectError: getReconnectErrorMessage(error),
      });
      return;
    }

    get().registerMatchCallbacks();

    try {
      await nakama.joinMatch(matchId, state.lastMatchToken || undefined, state.lastMatchMetadata || undefined);
      if (!isCurrent()) return;
      set({
        matchId,
        lastMatchId: matchId,
        lastMatchUserId: getSessionUserId(),
        matchJoinInProgress: false,
        manualReconnectError: null,
        connectionState: nakama.getConnectionState(),
        leftIntentionally: false,
        lastDisconnectAt: null,
        leavePromptOpen: false,
      });
      saveStoredMatch(matchId, state.lastMatchToken || null, state.lastMatchMetadata || null);
      requestTimeSyncSafe();
    } catch (error) {
      if (!isCurrent()) return;
      let resultChecked = false;
      try {
        const completed = await nakama.rpc<{ accepted?: boolean; pending?: boolean; result: MatchEndData | null }>('get_match_result', { matchId });
        if (!isCurrent()) return;
        resultChecked = completed.accepted === false;
        if (completed.result && state.lastMatchUserId === getSessionUserId()) {
          set({ matchId, manualReconnectInProgress: false });
          get().handleMatchEnd(completed.result, true);
          return;
        }
        if (completed.accepted && completed.pending && state.lastMatchUserId === getSessionUserId()) {
          set({ matchId, matchJoinInProgress: false, manualReconnectInProgress: false,
            manualReconnectError: 'Your match result is being finalized. It will appear here shortly.' });
          setTimeout(() => {
            if (getSessionUserId() === state.lastMatchUserId && (get().matchId || get().lastMatchId) === matchId && !get().leftIntentionally) void get().autoRejoinMatch();
          }, 3000);
          return;
        }
      } catch { /* Continue the normal reconnect error flow. */ }
      if (!isCurrent()) return;
      const reconnectError = getReconnectErrorMessage(error);
      const terminal = resultChecked && isTerminalReconnectError(error);
      if (terminal) {
        clearStoredMatch();
      }
      set({
        matchJoinInProgress: false,
        manualReconnectError: reconnectError,
        connectionState: nakama.getConnectionState() === 'connected' ? 'connected' : 'disconnected',
        ...(terminal ? {
          phase: 'error', error: reconnectError, matchId: null,
          lastMatchId: null,
          lastMatchToken: null,
          lastMatchMetadata: null,
          lastMatchUserId: null,
          leftIntentionally: true,
          lastDisconnectAt: null,
          leavePromptOpen: false,
        } : {}),
      });
    }
  },

  manualReconnect: async () => {
    const state = get();
    if (state.manualReconnectInProgress) return;
    if (state.matchJoinInProgress) {
      set({ manualReconnectError: 'Match join already in progress.' });
      return;
    }

    const now = Date.now();
    if (state.lastManualReconnectAt && now - state.lastManualReconnectAt < MANUAL_RECONNECT_COOLDOWN_MS) {
      set({ manualReconnectError: 'Please wait a moment and try again.' });
      return;
    }

    const matchId = state.matchId || state.lastMatchId;
    if (!matchId) {
      set({ manualReconnectError: 'No active match to reconnect to.' });
      return;
    }

    if (state.leftIntentionally) {
      set({ manualReconnectError: 'Match was left intentionally.' });
      return;
    }

    if (!state.lastDisconnectAt) {
      set({ manualReconnectError: 'Disconnect was too long ago. Start a new match.' });
      return;
    }

    if (!nakama.getSession()) {
      set({ manualReconnectError: 'Session expired. Please reopen the app.' });
      return;
    }
    const sessionUserId = getSessionUserId();
    const generation = searchGeneration;
    const isCurrent = () => generation === searchGeneration && sessionUserId === getSessionUserId();
    if (sessionUserId && state.lastMatchUserId !== sessionUserId) {
      clearStoredMatch();
      set({
        lastMatchId: null,
        lastMatchToken: null,
        lastMatchMetadata: null,
        lastMatchUserId: null,
        leftIntentionally: true,
        manualReconnectError: 'Stored match belongs to another account.',
      });
      return;
    }

    const currentMatchId = nakama.getCurrentMatchId();
    if (currentMatchId === matchId && nakama.getSocket() && nakama.getConnectionState() === 'connected') {
      set({
        matchId,
        lastMatchId: matchId,
        lastMatchUserId: sessionUserId,
        manualReconnectInProgress: false,
        matchJoinInProgress: false,
        manualReconnectError: null,
        connectionState: nakama.getConnectionState(),
        leftIntentionally: false,
        lastDisconnectAt: null,
        leavePromptOpen: false,
      });
      requestTimeSyncSafe();
      return;
    }

    if (nakama.getConnectionState() === 'reconnecting') {
      set({ manualReconnectError: 'Automatic reconnect is in progress.' });
      return;
    }

    set({
      manualReconnectInProgress: true,
      manualReconnectError: null,
      matchJoinInProgress: true,
      lastManualReconnectAt: now,
      connectionState: 'connecting',
    });

    try {
      if (!nakama.getSocket() || nakama.getConnectionState() !== 'connected') {
        await nakama.connect();
        if (!isCurrent()) return;
      }
    } catch (error) {
      if (!isCurrent()) return;
      set({
        manualReconnectInProgress: false,
        matchJoinInProgress: false,
        connectionState: 'disconnected',
        manualReconnectError: getReconnectErrorMessage(error),
      });
      return;
    }

    get().registerMatchCallbacks();

    try {
      await nakama.joinMatch(matchId, state.lastMatchToken || undefined, state.lastMatchMetadata || undefined);
      if (!isCurrent()) return;
      set({
        matchId,
        lastMatchId: matchId,
        lastMatchUserId: getSessionUserId(),
        manualReconnectInProgress: false,
        matchJoinInProgress: false,
        manualReconnectError: null,
        connectionState: nakama.getConnectionState(),
        leftIntentionally: false,
        lastDisconnectAt: null,
        leavePromptOpen: false,
      });
      saveStoredMatch(matchId, state.lastMatchToken || null, state.lastMatchMetadata || null);
      requestTimeSyncSafe();
    } catch (error) {
      if (!isCurrent()) return;
      let resultChecked = false;
      try {
        const completed = await nakama.rpc<{ accepted?: boolean; pending?: boolean; result: MatchEndData | null }>('get_match_result', { matchId });
        if (!isCurrent()) return;
        resultChecked = completed.accepted === false;
        if (completed.result && state.lastMatchUserId === getSessionUserId()) {
          set({ matchId, manualReconnectInProgress: false });
          get().handleMatchEnd(completed.result, true);
          return;
        }
        if (completed.accepted && completed.pending && state.lastMatchUserId === getSessionUserId()) {
          set({ matchId, matchJoinInProgress: false, manualReconnectInProgress: false,
            manualReconnectError: 'Your match result is being finalized. It will appear here shortly.' });
          setTimeout(() => {
            if (getSessionUserId() === state.lastMatchUserId && (get().matchId || get().lastMatchId) === matchId && !get().leftIntentionally) void get().autoRejoinMatch();
          }, 3000);
          return;
        }
      } catch { /* Continue the normal reconnect error flow. */ }
      if (!isCurrent()) return;
      const reconnectError = getReconnectErrorMessage(error);
      const terminal = resultChecked && isTerminalReconnectError(error);
      if (terminal) {
        clearStoredMatch();
      }
      set({
        manualReconnectInProgress: false,
        matchJoinInProgress: false,
        manualReconnectError: reconnectError,
        connectionState: nakama.getConnectionState() === 'connected' ? 'connected' : 'disconnected',
        ...(terminal ? {
          phase: 'error', error: reconnectError, matchId: null,
          lastMatchId: null,
          lastMatchToken: null,
          lastMatchMetadata: null,
          lastMatchUserId: null,
          leftIntentionally: true,
          lastDisconnectAt: null,
          leavePromptOpen: false,
        } : {}),
      });
    }
  },

  requestRematch: async () => {
    const state = get();
    if (!rematchWindowOpen(state) || state.rematchRequested) return;
    const generation = searchGeneration, owner = getSessionUserId(), matchId = state.matchId;
    const current = () => generation === searchGeneration && owner === getSessionUserId()
      && get().phase === 'ended' && get().matchId === matchId;

    set({ rematchRequested: true, rematchFailed: false });
    try {
      await nakama.requestRematch();
      if (!current()) return;
      gameSounds.onClick();
    } catch (error) {
      if (!current()) return;
      console.error('Error requesting rematch:', error);
      set({ rematchFailed: true, rematchRequested: false });
    }
  },

  joinRematch: async () => {
    const state = get();
    const { rematchMatchId, matchJoinInProgress } = state;
    let previousMatch: Partial<GameState> = {};
    if (!rematchMatchId || matchJoinInProgress || state.phase !== 'ended' || state.isSpectator || !state.rematchRequested) return;

    const generation = ++searchGeneration;
    const owner = getSessionUserId();
    const isCurrent = () => generation === searchGeneration && owner === getSessionUserId();

    try {
      set({ matchJoinInProgress: true, phase: 'joining_rematch' });
      if (!isCurrent()) return;
      // Leave current match and join the rematch
      await nakama.leaveMatch();
      if (!isCurrent()) return;
      // The socket starts routing the new match's packets before the join
      // promise settles. Clear the old round and install the new identity first.
      const freshMatch = {
        matchId: rematchMatchId,
        phase: 'joining_rematch',
        matchmakingRequested: false,
        queueMode: 'ranked',
        matchConduct: null,
        matchRatingPolicy: null,
        matchSeason: null,
        rematchRequested: false,
        opponentRematchRequested: false,
        rematchMatchId: null,
        rematchFailed: false,
        matchPacing: DEFAULT_MATCH_PACING,
        currentQuestion: null,
        roundIntro: null,
        mediaPreflight: null,
        countdownStartedAtMs: null,
        countdownEndsAtMs: null,
        selectedAnswer: null,
        answerSubmitted: false,
        answerSentAtServerMs: null,
        opponentAnswerIndex: null,
        opponentAnswered: false,
        lastReveal: null,
        pendingQuestion: null,
        matchResult: null,
        questionHistory: [],
        lastMatchId: rematchMatchId,
        lastMatchToken: null,
        lastMatchMetadata: null,
        lastMatchUserId: getSessionUserId(),
        isSpectator: false,
        leftIntentionally: false,
        manualReconnectError: null,
        lastDisconnectAt: null,
        leavePromptOpen: false,
        // Reset timing state for fresh time sync
        questionTimeRemaining: 15,
        questionStartServerMs: null,
        timeLimitMs: 15000,
        // Keep serverTimeOffsetMs and estimatedRttMs as they're still valid
        // Reset player answer states
        players: get().players.map(p => ({ ...p, score: 0, hasAnswered: false })),
        countdown: 3,
        error: null,
      } satisfies Partial<GameState>;
      const fields = Object.keys(freshMatch) as (keyof GameState)[];
      previousMatch = Object.fromEntries(fields.map(key => [key, state[key]]));
      set(freshMatch);
      await nakama.joinMatch(rematchMatchId);
      if (!isCurrent() || get().matchId !== rematchMatchId || !get().matchJoinInProgress) return;
      set({ matchJoinInProgress: false });
      saveStoredMatch(rematchMatchId, null, null);
      requestTimeSyncSafe();
    } catch (error) {
      if (!isCurrent()) return;
      if (get().matchId === rematchMatchId && get().phase === 'ended') return;
      console.error('Error joining rematch:', error);
      // A rejected join still needs the original result and review to render.
      set({ ...previousMatch, phase: 'ended', rematchFailed: true, rematchRequested: false,
        opponentRematchRequested: false, rematchMatchId: null, matchJoinInProgress: false });
    }
  },

  // Event handlers
  handleMatchFound: async (data: MatchmakerMatched) => {
    const generation = searchGeneration;
    const owner = getSessionUserId();
    const isCurrent = () => generation === searchGeneration && owner === getSessionUserId();
    const state = get();
    if (state.matchJoinInProgress) {
      return;
    }
    if (state.cancellationPending && data.matchId && (state.phase === 'searching' || state.phase === 'error')) {
      // A valid assignment wins a cancellation race. joinDirectMatch owns
      // retry and invalidates any outstanding cancellation response.
      await state.joinDirectMatch(data.matchId, data.token || undefined).catch(() => {});
      return;
    }
    if (!state.matchmakingRequested) {
      return;
    }
    if (!data.matchId) {
      if (state.searchRecoveryAttempts < 2 && state.queueParentCategory) {
        set({ searchRecoveryAttempts: state.searchRecoveryAttempts + 1, matchmakerTicket: null });
        try {
          const ticket = await nakama.findMatch(state.queueParentCategory, undefined, undefined, undefined,
            state.queueSubcategories, state.queueAllInCategory);
          if (isCurrent() && get().phase === 'searching') set({ matchmakerTicket: ticket.ticket });
          return;
        } catch { /* Bound authoritative allocation failures; never join a relay token. */ }
        if (!isCurrent() || get().phase !== 'searching' || !get().matchmakingRequested) return;
      }
      clearMatchmakingTimers();
      void nakama.cancelMatchmaking().catch(() => undefined);
      clearStoredMatch();
      set({ phase: 'error', error: 'A compatible match could not be created. Please search again.',
        matchmakingRequested: false, matchmakerTicket: null, matchJoinInProgress: false });
      return;
    }
    clearMatchmakingTimers();
    gameSounds.onMatchFound();
    const { settings } = useSettingsStore.getState();
    if (settings.matchFoundNotification) {
      const categoryLabel = state.queueParentCategory
        ? (() => {
            if (state.queueAllInCategory || state.queueSubcategories.length === 0) {
              return `Topic: ${state.queueParentCategory} (All subcategories)`;
            }
            if (state.queueSubcategories.length === 1) {
              return `Topic: ${state.queueParentCategory} / ${state.queueSubcategories[0]}`;
            }
            return `Topic: ${state.queueParentCategory} (${state.queueSubcategories.length} subcategories)`;
          })()
        : 'A match is ready.';
      notifyIfAllowed('Match found', {
        preferences: settings,
        body: categoryLabel,
        tag: 'match-found',
        // Avoid overlapping the OS notification sound with our custom match-found audio.
        silent: settings.soundEffectsEnabled,
        onlyWhenHidden: true,
      });
    }
    set({
      phase: 'matched',
      matchmakingRequested: false,
      matchmakerTicket: null,
      matchJoinInProgress: true,
      lastMatchId: data.matchId,
      lastMatchToken: data.token,
      lastMatchUserId: getSessionUserId(),
      leftIntentionally: false,
      lastDisconnectAt: null,
      manualReconnectError: null,
      leavePromptOpen: false,
      isSpectator: false,
      lastMatchMetadata: null,
      matchCategory: null, matchRatingPolicy: null, matchSeason: null,
      matchPacing: DEFAULT_MATCH_PACING,
      queueMode: 'ranked',
      matchMode: 'ranked',
    });

    try {
      // Join the match
      await nakama.joinMatch(data.matchId, data.token);
      if (!isCurrent()) return;
      set({ matchId: data.matchId, matchJoinInProgress: false });
      saveStoredMatch(data.matchId, data.token || null, null);
      requestTimeSyncSafe();
    } catch (error) {
      if (!isCurrent()) return;
      console.error('Error joining match:', error);
      clearStoredMatch();
      set({
        phase: 'error',
        error: 'Failed to join match',
        matchJoinInProgress: false,
        matchmakingRequested: false,
      });
    }
  },

  handlePlayersJoined: (data: { season?: SeasonMatchPublic | null; mode?: MatchMode; ratingPolicy?: MatchRatingPolicyData | null; category?: string; parentCategory?: string | null; players: Array<{ userId?: string; oderId?: string; username: string; mmr: number; rankTier: string; connected?: boolean; avatarUrl?: string; customCoverUrl?: string; countryCode?: string | null; isBot?: boolean }> }) => {
    const session = nakama.getSession();
    const myUserId = session?.user_id;
    const existingPlayers = new Map(get().players.map(p => [p.userId, p]));

    // Map server format (userId/oderId) to client format (userId)
    const mappedPlayers: Player[] = data.players.map(p => {
      const resolvedUserId = p.userId || p.oderId || '';
      const existing = existingPlayers.get(resolvedUserId);
      return {
        userId: resolvedUserId,
        username: p.username?.trim() || 'Player',
        mmr: p.mmr,
        rankTier: p.rankTier,
        score: existing?.score ?? 0,
        hasAnswered: existing?.hasAnswered ?? false,
        connected: typeof p.connected === 'boolean' ? p.connected : (existing?.connected ?? true),
        avatarUrl: typeof p.avatarUrl === 'string' ? p.avatarUrl : existing?.avatarUrl || '',
        customCoverUrl: typeof p.customCoverUrl === 'string' ? p.customCoverUrl : existing?.customCoverUrl,
        countryCode: p.countryCode !== undefined ? p.countryCode : existing?.countryCode,
        isBot: p.isBot === true,
      };
    });

    const currentUserIsPlayer = Boolean(myUserId && mappedPlayers.some(p => p.userId === myUserId));
    const wasSpectator = get().isSpectator;
    const isSpectator = wasSpectator && !currentUserIsPlayer;
    const opponent = isSpectator ? null : mappedPlayers.find(p => p.userId !== myUserId);
    const matchState = get();

    if (wasSpectator && currentUserIsPlayer) {
      const storedMatchId = matchState.matchId || matchState.lastMatchId;
      if (storedMatchId) {
        saveStoredMatch(storedMatchId, matchState.lastMatchToken || null, null);
      }
    }

    set({
      players: mappedPlayers,
      ...(data.ratingPolicy ? { matchRatingPolicy: data.ratingPolicy } : {}),
      ...(data.season !== undefined && !('status' in (data.season || {})) ? { matchSeason: data.season as SeasonMatchPublic | null } : {}),
      ...(data.mode ? { matchMode: data.mode, queueMode: data.mode === 'practice' ? 'practice' : 'ranked' } as const : {}),
      ...(data.category ? { matchCategory: data.category } : {}),
      ...((!matchState.queueParentCategory || data.mode === 'challenge') && data.category
        ? queueForPlayedTopic(data.category, data.parentCategory, data.mode === 'ranked' ? data.ratingPolicy?.mode : undefined)
        : {}),
      opponentId: opponent?.userId || null,
      isSpectator,
      ...(wasSpectator && currentUserIsPlayer ? { lastMatchMetadata: null } : {}),
    });
  },

  handleCountdown: (data: MatchCountdownData) => {
    void data.parentCategory;
    if (['round_intro', 'question', 'reveal', 'ended'].includes(get().phase)) return;
    const firstCountdown = get().phase !== 'countdown';
    const previous = get().matchPacing;
    const resolvedPacing = normalizeMatchPacing(data.matchPacing, previous);
    set({
      phase: 'countdown',
      ...(data.ratingPolicy ? { matchRatingPolicy: data.ratingPolicy } : {}),
      ...(data.season !== undefined && !('status' in (data.season || {})) ? { matchSeason: data.season as SeasonMatchPublic | null } : {}),
      ...(data.mode ? { matchMode: data.mode } : {}),
      countdownStartedAtMs: Number.isFinite(data.startsAtMs) ? data.startsAtMs! : null,
      countdownEndsAtMs: Number.isFinite(data.endsAtMs) ? data.endsAtMs! : null,
      ...(Number.isFinite(data.serverTimeMs) ? { serverTimeOffsetMs: Date.now() - data.serverTimeMs! } : {}),
      countdown: clampWhole(
        typeof data.countdown === 'number' ? data.countdown : resolvedPacing.countdownSeconds,
        resolvedPacing.countdownSeconds,
        0,
        15
      ),
      matchCategory: typeof data.category === 'string' ? data.category : get().matchCategory,
      matchPacing: resolvedPacing,
    });
    if (firstCountdown && !get().isSpectator && !data.authoritativeSnapshot) {
      try { gameSounds.onCountdown(get().matchMode === 'tournament'); } catch { /* Optional feedback. */ }
    }
  },

  handleRoundIntro: (data: RoundIntroData) => {
    const state = get();
    if (!Number.isInteger(data.questionNumber) || data.questionNumber < 1 || data.questionNumber > data.totalQuestions) return;
    if (data.questionNumber <= (state.currentQuestion?.questionNumber || 0) || data.questionNumber < (state.roundIntro?.questionNumber || 0)) return;
    if (state.phase === 'ended' || state.phase === 'error') return;
    set({ phase: 'round_intro', roundIntro: data,
      ...(data.ratingPolicy ? { matchRatingPolicy: data.ratingPolicy } : {}),
      ...(data.season !== undefined && !('status' in (data.season || {})) ? { matchSeason: data.season as SeasonMatchPublic | null } : {}),
      ...(data.mode ? { matchMode: data.mode } : {}), mediaPreflight: null, pendingQuestion: null, selectedAnswer: null, answerSubmitted: false,
      matchCategory: data.category || state.matchCategory, matchPacing: normalizeMatchPacing(data.matchPacing, state.matchPacing),
      ...(Number.isFinite(data.serverTimeMs) ? { serverTimeOffsetMs: Date.now() - data.serverTimeMs - (state.estimatedRttMs || 0) / 2 } : {}),
      players: state.players.map(player => ({ ...player, score: data.scores?.[player.userId] ?? player.score, hasAnswered: false })),
    });
    if (!state.isSpectator && !data.authoritativeSnapshot && state.roundIntro?.questionNumber !== data.questionNumber && data.serverTimeMs < data.endsAtMs) {
      try {
        const key = `${state.matchId}:round:${data.questionNumber}`;
        if (data.stage === 'overtime' && data.blockQuestionNumber === 1) gameSounds.onDecisiveRound(key, true);
        else if (data.stage === 'regulation' && data.lastQuestionOfStage) gameSounds.onDecisiveRound(key, false);
        else gameSounds.onRoundIntro(key);
      } catch { /* Optional feedback. */ }
    }
  },

  handleMediaPreflight: async (data: MediaPreflightData) => {
    const state = get();
    if (state.isSpectator || !state.matchId || ['ended', 'idle', 'searching', 'error'].includes(state.phase)
      || !Number.isInteger(data.questionNumber) || data.questionNumber < 1
      || typeof data.questionId !== 'string' || typeof data.imageId !== 'string'
      || data.questionNumber < (state.roundIntro?.questionNumber || 0)
      || (['question', 'reveal'].includes(state.phase) && data.questionNumber <= (state.currentQuestion?.questionNumber || 0))) return;
    const matchId = state.matchId;
    const ownerId = nakama.getSession()?.user_id;
    if (!ownerId) return;
    set({ phase: 'round_intro', mediaPreflight: data });
    let status: 'ready' | 'failed' = 'ready';
    try { await preloadQuestionImage(data.imageId); }
    catch { status = 'failed'; }
    if (get().matchId !== matchId || get().phase !== 'round_intro'
      || get().mediaPreflight?.questionId !== data.questionId || nakama.getSession()?.user_id !== ownerId) return;
    try { await nakama.reportMediaReadiness(data.questionNumber, data.questionId, status); }
    catch { /* The server's bounded timeout resolves an unacknowledged preflight. */ }
  },

  handleQuestion: (data: QuestionData) => {
    const state = get();
    if (['ended', 'idle', 'searching'].includes(state.phase)) return;
    const resolvedPacing = normalizeMatchPacing(data.matchPacing, state.matchPacing);
    const currentQuestionNumber = state.currentQuestion?.questionNumber ?? 0;
    const incomingQuestionNumber = Number.isFinite(data.questionNumber)
      ? data.questionNumber
      : currentQuestionNumber + 1;

    if (incomingQuestionNumber < (state.roundIntro?.questionNumber || 0)) return;
    if (currentQuestionNumber > 0 && incomingQuestionNumber < currentQuestionNumber) {
      return;
    }

    // If we're in reveal phase, queue the question instead of transitioning immediately
    // RevealScreen consumes it immediately, following the server pacing.
    if (state.phase === 'reveal') {
      if (incomingQuestionNumber <= currentQuestionNumber) return;
      const pendingNumber = state.pendingQuestion?.questionNumber ?? 0;
      if (pendingNumber === 0 || incomingQuestionNumber >= pendingNumber) {
        set({ pendingQuestion: data, matchPacing: resolvedPacing });
      }
      return;
    }

    if (state.phase === 'question' && incomingQuestionNumber === currentQuestionNumber) {
      if (data.question.id !== state.currentQuestion?.question.id) return;
      // The second packet opens this round's options. Replays must never reset a selection,
      // replay sounds or hide already released options. The first release owns
      // the final answer window: a delayed server tick can postpone its opening.
      const accepted = data.answeredBy?.[nakama.getSession()?.user_id || ''] === true;
      const previouslyAccepted = state.currentQuestion.answeredBy?.[nakama.getSession()?.user_id || ''] === true;
      const freshUnanswered = data.authoritativeSnapshot && !accepted && !previouslyAccepted
        && state.answerSentAtServerMs != null && Number.isFinite(data.serverTimeMs)
        && data.serverTimeMs >= state.answerSentAtServerMs;
      const released = state.currentQuestion.answersAvailable === false && data.answersAvailable === true;
      set({
        ...(released || accepted || freshUnanswered ? { currentQuestion: {
          ...state.currentQuestion,
          ...(released ? { question: data.question, answersAvailable: true,
            questionStartTimeMs: data.questionStartTimeMs, answersOpenAtMs: data.answersOpenAtMs,
            answerDeadlineMs: data.answerDeadlineMs, timeLimitMs: data.timeLimitMs, timeLimit: data.timeLimit } : {}),
          ...(accepted || freshUnanswered ? { answeredBy: data.answeredBy, scores: data.scores } : {}),
        } } : {}),
        ...(released ? { questionStartServerMs: data.answersOpenAtMs ?? data.questionStartTimeMs,
          timeLimitMs: data.timeLimitMs ?? state.timeLimitMs,
          questionTimeRemaining: Math.ceil(Math.max(0, (data.answerDeadlineMs ??
            ((data.answersOpenAtMs ?? data.questionStartTimeMs) + (data.timeLimitMs ?? state.timeLimitMs)))
            - (Date.now() - (state.serverTimeOffsetMs || 0))) / 1000) } : {}),
        ...(accepted ? { answerSubmitted: true, answerSentAtServerMs: null } : {}),
        ...(freshUnanswered ? { answerSubmitted: false, selectedAnswer: null, answerSentAtServerMs: null } : {}),
        ...(accepted || freshUnanswered ? { players: state.players.map(player => ({ ...player,
          score: data.scores?.[player.userId] ?? player.score,
          hasAnswered: data.answeredBy?.[player.userId] ?? player.hasAnswered,
        })) } : {}),
      });
      return;
    }
    // The server may advance early after both players answer. A missing reveal
    // must not hold the next question behind the previous question's timer.

    // Process the question immediately (not in reveal phase)
    get()._processQuestion(data);
  },

  // Internal method to process a question (either immediately or after countdown)
  _processQuestion: (data: QuestionData) => {
    const state = get();
    const resolvedPacing = normalizeMatchPacing(data.matchPacing, state.matchPacing);
    const currentQuestionNumber = state.currentQuestion?.questionNumber ?? 0;
    if (currentQuestionNumber > 0 && Number.isFinite(data.questionNumber) && data.questionNumber < currentQuestionNumber) {
      return;
    }

    const answeredBy = data.answeredBy || {};
    const myUserId = nakama.getSession()?.user_id;
    const isSpectator = state.isSpectator;
    const alreadyAnswered = !isSpectator && myUserId ? answeredBy[myUserId] === true : false;
    const serverTimeMs = Number.isFinite(data.serverTimeMs) ? data.serverTimeMs : Date.now();
    const questionStartTimeMs = Number.isFinite(data.questionStartTimeMs) ? data.questionStartTimeMs : serverTimeMs;
    const timeLimitMs = Number.isFinite(data.timeLimitMs)
      ? data.timeLimitMs
      : (typeof data.timeLimit === 'number' ? data.timeLimit * 1000 : 15000);
    const safetyMs = 50;
    const estimatedRtt = state.estimatedRttMs ?? 0;
    const rttAdjustMs = Number.isFinite(estimatedRtt) ? estimatedRtt / 2 : 0;
    const fallbackOffsetMs = (Date.now() - serverTimeMs) - rttAdjustMs - safetyMs;
    const currentOffset = state.serverTimeOffsetMs ?? fallbackOffsetMs;
    const serverTimeOffsetMs = Number.isFinite(currentOffset)
      ? currentOffset
      : fallbackOffsetMs;
    const remainingMs = Math.max(0, (data.answerDeadlineMs ?? ((data.answersOpenAtMs ?? questionStartTimeMs) + timeLimitMs)) - (Date.now() - serverTimeOffsetMs));

    // Reset answer state for new question
    set({
      phase: 'question',
      roundIntro: null,
      mediaPreflight: null,
      currentQuestion: data,
      ...(data.ratingPolicy ? { matchRatingPolicy: data.ratingPolicy } : {}),
      ...(data.season !== undefined && !('status' in (data.season || {})) ? { matchSeason: data.season as SeasonMatchPublic | null } : {}),
      ...(data.mode ? { matchMode: data.mode } : {}),
      matchCategory: typeof data.category === 'string' && data.category.length > 0 ? data.category : state.matchCategory,
      matchPacing: resolvedPacing,
      selectedAnswer: null,
      answerSubmitted: alreadyAnswered,
      answerSentAtServerMs: null,
      questionTimeRemaining: Math.ceil(remainingMs / 1000),
      questionStartServerMs: questionStartTimeMs,
      // Reset serverTimeOffsetMs to recalculate from fresh data for new questions
      serverTimeOffsetMs,
      timeLimitMs: timeLimitMs,
      // Reset opponent answer state for new question
      opponentAnswerIndex: null,
      opponentAnswered: false,
      // Clear pending question since we're processing it
      pendingQuestion: null,
      players: state.players.map(p => ({
        ...p,
        score: data.scores[p.userId] ?? p.score,
        hasAnswered: typeof answeredBy[p.userId] === 'boolean' ? answeredBy[p.userId] : false,
      })),
    });
    const age = serverTimeMs - (data.questionShownAtMs ?? questionStartTimeMs);
    if (!isSpectator && !alreadyAnswered && !data.authoritativeSnapshot && age <= 1000
      && (state.currentQuestion?.question.id !== data.question.id || data.questionNumber > currentQuestionNumber)) {
      try { gameSounds.onQuestionReveal(`${state.matchId}:round:${data.questionNumber}`); } catch { /* Commit the question even if audio fails. */ }
    }
  },

  // Called by RevealScreen when countdown completes - transitions to the pending question
  consumePendingQuestion: () => {
    const { pendingQuestion, currentQuestion, phase } = get();
    if (pendingQuestion && phase === 'reveal' && pendingQuestion.questionNumber > (currentQuestion?.questionNumber || 0)) {
      get()._processQuestion(pendingQuestion);
    } else if (pendingQuestion) {
      set({ pendingQuestion: null });
    }
  },

  handleMatchConduct: (data: MatchConductData) => {
    const state = get();
    if (data.matchId !== (state.matchId || state.lastMatchId)) return;
    if (state.matchConduct?.matchId === data.matchId && state.matchConduct.serverTimeMs > data.serverTimeMs) return;
    set({matchConduct:{...data,receivedAt:Date.now()}});
  },

  handlePlayerLeft: (data: { userId: string }) => {
    set({
      players: get().players.map(p =>
        p.userId === data.userId ? { ...p, connected: false } : p
      ),
    });
  },

  handleOpponentAnswered: (data: { userId: string; questionNumber?: number }) => {
    const session = nakama.getSession();
    const myUserId = session?.user_id;
    const isOpponent = data.userId !== myUserId;
    const isSpectator = get().isSpectator;
    if (get().phase !== 'question' || (data.questionNumber != null && data.questionNumber !== get().currentQuestion?.questionNumber)) return;
    const wasAnswered = get().players.find(player => player.userId === data.userId)?.hasAnswered;

    set({
      players: get().players.map(p =>
        p.userId === data.userId ? { ...p, hasAnswered: true } : p
      ),
      ...(!isSpectator && isOpponent ? {
        opponentAnswered: true,
      } : {}),
    });
    if (!isSpectator && !isOpponent && !wasAnswered && get().selectedAnswer != null) {
      try { gameSounds.onAnswerReceived(); } catch { /* Receipt feedback is optional. */ }
    }
  },

  handleReveal: (data: AnswerRevealData) => {
    const state = get();
    if (state.phase === 'ended' || state.phase === 'idle' || state.phase === 'searching') return;
    const resolvedPacing = normalizeMatchPacing(data.matchPacing, state.matchPacing);
    const currentQuestion = state.currentQuestion;
    const players = state.players;
    const isSpectator = state.isSpectator;
    const revealQuestionNumber = Number.isFinite(data.questionNumber) ? (data.questionNumber as number) : null;
    if (revealQuestionNumber !== null && currentQuestion?.questionNumber && revealQuestionNumber < currentQuestion.questionNumber) {
      return;
    }
    if (revealQuestionNumber !== null && currentQuestion?.questionNumber && revealQuestionNumber > currentQuestion.questionNumber) {
      set({ lastReveal: data, matchPacing: resolvedPacing });
      return;
    }
    if (!currentQuestion) {
      set({
        lastReveal: data,
        matchCategory: typeof data.category === 'string' && data.category.length > 0 ? data.category : state.matchCategory,
        matchPacing: resolvedPacing,
      });
      return;
    }

    // Find my userId and opponent
    const sessionUserId = nakama.getSession()?.user_id || '';
    const myUserId = sessionUserId || players[0]?.userId || '';
    const opponentId = state.opponentId || players.find(p => p.userId !== myUserId)?.userId || '';

    const myResult = data.playerResults[myUserId];
    const opponentResult = data.playerResults[opponentId];

    const alreadyRevealed = state.lastReveal?.questionNumber === currentQuestion.questionNumber;
    const resolveScore = (player: Player) => {
      const result = data.playerResults[player.userId];
      const baseScore = player.score ?? 0;
      const gained = result?.scoreGained ?? 0;
      const reportedTotal = result?.totalScore;
      if (typeof reportedTotal === 'number') {
        return reportedTotal;
      }
      return alreadyRevealed ? baseScore : baseScore + gained;
    };

    if (isSpectator) {
      set({
        phase: 'reveal',
        lastReveal: data,
        matchCategory: typeof data.category === 'string' && data.category.length > 0 ? data.category : state.matchCategory,
        matchPacing: resolvedPacing,
        players: players.map(p => ({
          ...p,
          score: resolveScore(p),
        })),
      });
      return;
    }

    // Build review item for question history
    const reviewItem: QuestionReviewItem = {
      blockLength: currentQuestion?.blockLength ?? currentQuestion?.totalQuestions,
      timeLimitMs: currentQuestion?.timeLimitMs,
      questionId: currentQuestion?.question.id,
      questionNumber: currentQuestion?.questionNumber || 0,
      questionText: currentQuestion?.question.text || '',
      passage: currentQuestion?.question.passage,
      image: currentQuestion?.question.image,
      options: currentQuestion?.question.options || [],
      correctIndex: data.correctIndex,
      explanation: data.explanation || '',
      myAnswerIndex: myResult?.answerIndex ?? null,
      myCorrect: myResult?.correct || false,
      myTimeMs: myResult?.timeMs ?? null,
      myScoreBreakdown: myResult?.scoreBreakdown,
      myScoreGained: myResult?.scoreGained,
      myStreak: myResult?.streak,
      opponentScoreGained: opponentResult?.scoreGained,
      opponentAnswerIndex: opponentResult?.answerIndex ?? null,
      opponentCorrect: opponentResult?.correct || false,
    };

    set({
      phase: 'reveal',
      lastReveal: data,
      pendingQuestion: state.pendingQuestion?.questionNumber && state.pendingQuestion.questionNumber > currentQuestion.questionNumber
        ? state.pendingQuestion : null,
      matchCategory: typeof data.category === 'string' && data.category.length > 0 ? data.category : state.matchCategory,
      matchPacing: resolvedPacing,
      questionHistory: [...state.questionHistory.filter(item => item.questionNumber !== reviewItem.questionNumber), reviewItem],
      players: players.map(p => ({
        ...p,
        score: resolveScore(p),
      })),
    });
    // Commit the authoritative result before optional feedback. Replayed
    // reveals neither repeat the cue nor award the same visual twice.
    if (!alreadyRevealed && !data.authoritativeSnapshot) {
      const feedback = normalizeFeedbackSnapshot(resolvedPacing.feedback);
      const gain = feedback.sound ? feedback.soundGain : 0;
      try {
        if (myResult?.correct) {
          const length = streakLength(currentQuestion);
          if (feedback.streakCelebrations && isStreakMilestone(myResult.streak, length, feedback.milestones)) gameSounds.onStreak(streakTier(myResult.streak, length, feedback.milestones), gain);
          else gameSounds.onAnswerCorrect(gain);
        } else if (myResult && myResult.answerIndex == null) gameSounds.onTimeout(gain);
        else gameSounds.onAnswerWrong(gain);
      } catch { /* A failed sound or vibration cannot interrupt the match. */ }
    }
  },

  handleMatchReview: (data: MatchReviewData) => {
    const state = get();
    if (state.isSpectator || data.userId !== nakama.getSession()?.user_id
        || data.matchId !== (state.matchId || state.lastMatchId)) return;
    // A snapshot can overlap a live reveal. Merge by round without replaying sounds,
    // score effects, or phase changes, and keep any newer live rounds already received.
    const byRound = new Map(state.questionHistory.map(item => [item.questionNumber, item]));
    for (const item of data.questions) byRound.set(item.questionNumber, item);
    set({questionHistory: [...byRound.values()].sort((a, b) => a.questionNumber - b.questionNumber)});
  },

  handleMatchEnd: (data: MatchEndData, fromArchive = false) => {
    if (!isMatchEndData(data)) {
      get().handleError(new Error('The match result could not be read. Please reconnect to recover it.'));
      return;
    }
    const previousResult = get().phase === 'ended' ? get().matchResult : null;
    const recovered = fromArchive || data.authoritativeSnapshot === true || previousResult?.recovered === true;
    if (data.matchId && data.matchId !== get().matchId && data.matchId !== get().lastMatchId) {
      const pending = pendingMatchResults.get(data.matchId);
      if (pending && data.resultRevision !== 0 && !data.ratingPending) finishPendingMatchResult(pending);
      return;
    }
    const leaving = leaveOperation;
    if (leaving && get().leaveInProgress && leaving.owner === getSessionUserId()
      && (get().matchId === leaving.matchId || get().lastMatchId === leaving.matchId)) {
      if (!leaving.result || (data.resultRevision ?? 1) >= (leaving.result.resultRevision ?? 1)) leaving.result = data;
      // The server publishes a confirmed result only after releasing ownership.
      // Finish the user's navigation once, without mounting Results or playing
      // its outcome sounds. Old HTTP callbacks cannot affect the next match.
      if (data.matchId === leaving.matchId && (data.resultRevision ?? 0) > 0 && !data.ratingPending) leaving.complete();
      return;
    }
    if (previousResult && (data.resultRevision ?? 1) <= (previousResult.resultRevision ?? 1)) return;
    const isSpectator = get().isSpectator;
    const resolvedMode: MatchMode = data.mode || get().matchMode || 'ranked';
    const session = nakama.getSession();
    const myUserId = session?.user_id;
    const { matchId, players, queueParentCategory, questionHistory } = get();
    const scoreIds = Object.keys(data.finalScores);
    const needsRoster = !isSpectator && !!myUserId && scoreIds.some(id => !players.some(player => player.userId === id));
    const category = data.category || get().matchCategory;
    const authUser = needsRoster ? useAuthStore.getState().user : null;
    const restoredPlayers: Player[] = needsRoster ? scoreIds.map(userId => {
      const existing = players.find(player => player.userId === userId);
      if (existing) return existing;
      const self = userId === myUserId && authUser?.userId === userId ? authUser : null;
      return { userId, username: self?.displayName || self?.username || '', avatarUrl: self?.photoUrl,
        score: data.finalScores[userId], hasAnswered: false, connected: false,
        mmr: data.mmrChanges[userId]?.newMmr ?? 0, rankTier: data.mmrChanges[userId]?.newRankTier || '' };
    }) : players;
    const cancelled = ['all_disconnected', 'waiting_timeout', 'insufficient_questions', 'media_unavailable', 'ranked_reset',
      'terminated', 'tournament_cancelled', 'configuration_unavailable', 'cancelled'].includes(data.reason || '');
    const outcome: NonNullable<MatchResult['outcome']> = cancelled ? 'cancelled_void'
      : data.reason === 'no_show' ? 'no_show'
        : data.resultRevision === 0 || data.ratingPending ? 'result_pending'
          : data.winnerId === null ? 'completed_draw'
            : data.winnerId === myUserId ? 'completed_win' : 'completed_loss';
    set({
      phase: 'ended',
      matchmakingRequested: false,
      ...(needsRoster ? { players: restoredPlayers, opponentId: restoredPlayers.find(p => p.userId !== myUserId)?.userId || null } : {}),
      ...(category && !isSpectator && (needsRoster || !queueParentCategory || resolvedMode === 'challenge' || resolvedMode === 'bot')
        ? queueForPlayedTopic(category, null, resolvedMode === 'ranked' ? data.ratingPolicy?.mode : undefined) : {}),
      matchResult: {
        outcome,
        recovered,
        resultRevision: data.resultRevision,
        ratingPending: data.ratingPending,
        season: data.season !== undefined ? data.season : previousResult?.season,
        tournamentId: typeof get().lastMatchMetadata?.tournamentId === 'string'
          ? get().lastMatchMetadata!.tournamentId as string
          : previousResult?.tournamentId,
        rematchAvailable: data.rematchAvailable,
        rematchExpiresAt: data.rematchExpiresAt,
        winnerId: data.winnerId,
        isDraw: outcome === 'completed_draw',
        finalScores: data.finalScores,
        mmrChanges: data.mmrChanges,
        playerStats: data.playerStats,
        reason: data.reason,
        rankedAdmissionError: data.rankedAdmissionError,
        mode: resolvedMode,
        practiceSummary: data.practiceSummary,
      },
      matchJoinInProgress: false,
      lastMatchId: null,
      lastMatchToken: null,
      lastMatchMetadata: null,
      lastMatchUserId: null,
      matchCategory: typeof data.category === 'string' && data.category.length > 0 ? data.category : get().matchCategory,
      matchMode: resolvedMode,
      ...(data.ratingPolicy ? { matchRatingPolicy: data.ratingPolicy } : {}),
      ...(data.season !== undefined && !('status' in (data.season || {})) ? { matchSeason: data.season as SeasonMatchPublic | null } : {}),
      queueMode: resolvedMode === 'practice' ? 'practice' : 'ranked',
      leftIntentionally: true,
      lastDisconnectAt: null,
      manualReconnectError: null,
      manualReconnectInProgress: false,
      lastManualReconnectAt: null,
      leavePromptOpen: false,
    });
    const pendingResult = data.resultRevision === 0 || data.ratingPending;
    if (matchId && myUserId && !isSpectator && !pendingResult && !cancelled && data.reason !== 'no_show'
      && (needsRoster || questionHistory.length < (data.playerStats[myUserId]?.totalAnswers || 0))) {
      void restoreResultArchive(matchId, myUserId);
    }
    // Only a confirmed outcome earns a result cue, after the state is committed.
    if (!recovered && (typeof document === 'undefined' || !document.hidden) && !isSpectator && !cancelled && !pendingResult && (!previousResult || previousResult.outcome === 'result_pending')) {
      try {
        if (data.winnerId === myUserId || resolvedMode === 'practice') gameSounds.onVictory(resolvedMode === 'tournament');
        else if (data.winnerId === null) gameSounds.onDraw();
        else gameSounds.onDefeat(resolvedMode === 'tournament');
      } catch { /* Results remain available even if feedback fails. */ }
    }
    if (pendingResult && get().matchId && !isSpectator) {
      const matchId = get().matchId!;
      saveStoredMatch(matchId, null, get().matchResult?.tournamentId ? { tournamentId: get().matchResult!.tournamentId } : null);
      watchPendingMatchResult(matchId, get().matchCategory, resolvedMode);
    } else {
      if (get().matchId) forgetPendingMatchResult(get().matchId!);
      clearStoredMatch();
    }

    if (!pendingResult) refreshMatchRatings(get().matchCategory, resolvedMode, isSpectator);
  },

  handleTimeSync: (data: { clientTimeMs: number; serverReceiveTimeMs: number; serverSendTimeMs: number }) => {
    const t0 = data.clientTimeMs;
    const t1 = data.serverReceiveTimeMs;
    const t2 = data.serverSendTimeMs;
    const t3 = Date.now();

    if (![t0, t1, t2].every(value => Number.isFinite(value))) {
      return;
    }

    // Validate exchange duration without assuming device and server clocks agree.
    const processingMs = t2 - t1;
    // RTT calculation: ensure it's positive and reasonable (max 10 seconds)
    const rawRttMs = (t3 - t0) - processingMs;
    if (processingMs < 0 || processingMs > 10000 || rawRttMs < 0 || rawRttMs > 10000) return;
    const rttMs = Math.max(0, Math.min(rawRttMs, 10000));

    // A valid device offset can exceed one minute.
    const rawOffsetMs = ((t0 - t1) + (t3 - t2)) / 2;

    const safetyMs = 50;
    const conservativeOffsetMs = rawOffsetMs - safetyMs;

    const prevOffset = get().serverTimeOffsetMs;
    const prevRtt = get().estimatedRttMs;

    // Only apply smoothing if the new value is within reasonable range of previous
    const MAX_OFFSET_JUMP_MS = 5000;
    const useSmoothing = typeof prevOffset === 'number' &&
      Math.abs(conservativeOffsetMs - prevOffset) < MAX_OFFSET_JUMP_MS;

    const smoothedOffset = useSmoothing
      ? (prevOffset * 0.8 + conservativeOffsetMs * 0.2)
      : conservativeOffsetMs;
    const smoothedRtt = typeof prevRtt === 'number'
      ? (prevRtt * 0.8 + rttMs * 0.2)
      : rttMs;

    set({
      serverTimeOffsetMs: smoothedOffset,
      estimatedRttMs: smoothedRtt,
    });
  },

  handleDisconnect: () => {
    const { phase } = get();

    if (['searching', 'matched', 'countdown', 'round_intro', 'question', 'reveal'].includes(phase)) {
      set({
        connectionState: 'reconnecting',
        reconnectAttempt: 0,
        reconnectMax: null,
        lastDisconnectAt: get().lastDisconnectAt || Date.now(),
        manualReconnectError: null,
      });
    }
  },

  handleReconnecting: (attempt: number, maxAttempts: number) => {
    set({
      connectionState: 'reconnecting',
      reconnectAttempt: attempt,
      reconnectMax: maxAttempts,
    });
  },

  handleReconnected: () => {
    const state = get();
    const currentMatchId = nakama.getCurrentMatchId();
    const hasRecentDisconnect = !!state.lastDisconnectAt;
    const targetMatchId = state.matchId || state.lastMatchId;

    if (state.phase === 'searching' && state.matchmakingRequested) {
      set({
        connectionState: 'connected',
        reconnectAttempt: null,
        reconnectMax: null,
        lastDisconnectAt: null,
        manualReconnectInProgress: false,
        manualReconnectError: null,
        leavePromptOpen: false,
      });
      void get().startSearching();
      return;
    }

    if (hasRecentDisconnect && targetMatchId && !state.leftIntentionally) {
      if (currentMatchId && currentMatchId === targetMatchId) {
        set({
          connectionState: 'connected',
          reconnectAttempt: null,
          reconnectMax: null,
          manualReconnectInProgress: false,
          manualReconnectError: null,
          lastDisconnectAt: null,
          leavePromptOpen: false,
        });
        requestTimeSyncSafe();
        return;
      }
      set({
        connectionState: 'connected',
        reconnectAttempt: null,
        reconnectMax: null,
        manualReconnectInProgress: false,
        manualReconnectError: null,
        leavePromptOpen: false,
      });
      void get().autoRejoinMatch();
      return;
    }

    if (state.matchId && currentMatchId && state.matchId !== currentMatchId) {
      set({
        phase: 'error',
        error: 'Reconnected to a different match session. Please start a new game.',
        matchId: null,
        players: [],
        opponentId: null,
        countdown: 3,
        matchPacing: DEFAULT_MATCH_PACING,
        currentQuestion: null,
        roundIntro: null,
        countdownStartedAtMs: null,
        countdownEndsAtMs: null,
        selectedAnswer: null,
        answerSubmitted: false,
        questionTimeRemaining: 15,
        questionStartServerMs: null,
        serverTimeOffsetMs: null,
        timeLimitMs: 15000,
        estimatedRttMs: null,
        lastReveal: null,
        pendingQuestion: null,
        matchResult: null,
        connectionState: 'connected',
        reconnectAttempt: null,
        reconnectMax: null,
        matchJoinInProgress: false,
        lastMatchId: null,
        lastMatchToken: null,
        lastMatchMetadata: null,
        lastMatchUserId: null,
        leftIntentionally: true,
        lastDisconnectAt: null,
        manualReconnectInProgress: false,
        manualReconnectError: null,
        lastManualReconnectAt: null,
        leavePromptOpen: false,
      });
      return;
    }

    set({
      connectionState: 'connected',
      reconnectAttempt: null,
      reconnectMax: null,
      lastDisconnectAt: null,
      manualReconnectInProgress: false,
      manualReconnectError: null,
      leftIntentionally: false,
      leavePromptOpen: false,
    });
    requestTimeSyncSafe();
  },

  handleReconnectFailed: () => {
    const { phase } = get();
    if (phase === 'searching') {
      clearMatchmakingTimers();
      set({
        phase: 'error',
        matchmakingRequested: false,
        matchmakerTicket: null,
        connectionState: 'disconnected',
        reconnectAttempt: null,
        reconnectMax: null,
        matchJoinInProgress: false,
        manualReconnectInProgress: false,
        manualReconnectError: null,
        error: 'Connection lost while searching. Please try again.',
      });
      return;
    }

    if (['matched', 'countdown', 'round_intro', 'question', 'reveal'].includes(phase)) {
      set({
        connectionState: 'disconnected',
        reconnectAttempt: null,
        reconnectMax: null,
        matchJoinInProgress: false,
        manualReconnectInProgress: false,
        manualReconnectError: 'Connection lost. Reconnect or leave.',
      });
      return;
    }

    set({
      connectionState: 'disconnected',
      reconnectAttempt: null,
      reconnectMax: null,
      matchJoinInProgress: false,
      manualReconnectInProgress: false,
    });
  },

  handleError: (error: Error) => {
    console.error('Game error:', error);
    set({
      phase: 'error',
      matchmakingRequested: false,
      error: error.message,
      matchJoinInProgress: false,
      manualReconnectInProgress: false,
    });
  },

  handleRematchRequested: (data: { requesterId: string; requesterUsername: string }) => {
    if (!rematchWindowOpen(get()) || data.requesterId === nakama.getSession()?.user_id) return;
    set({ opponentRematchRequested: true });
    gameSounds.onMatchFound();
  },

  handleRematchMatchCreated: (data: { matchId: string; category: string }) => {
    const state = get();
    // Only a confirmed negotiation may deliver a new assignment. The server
    // may create it just before the old result's offer deadline, so an already
    // accepted assignment remains joinable after that deadline.
    if (state.phase !== 'ended' || state.isSpectator || !state.rematchRequested || state.rematchFailed) return;
    set({
      rematchMatchId: data.matchId,
      matchCategory: data.category || state.matchCategory,
    });

    if (state.phase === 'ended' && !state.isSpectator && state.rematchRequested) {
      void get().joinRematch();
    }
  },

  handleRematchFailed: (data: { error?: string; reason?: string }) => {
    if (get().phase !== 'ended' || !get().rematchRequested) return;
    console.error('Rematch failed:', data.error || data.reason);
    set({ rematchFailed: true, rematchRequested: false, opponentRematchRequested: false, rematchMatchId: null });
  },
}));

// Loaded lazily with gameplay: account changes must clear local Results and
// rematch negotiations without cancelling a real game on the server.
export function resetGameSession(owner: string | null): void {
  ++searchGeneration;
  leaveOperation = null;
  clearMatchmakingTimers();
  nakama.clearMatchEventCallbacks();
  const saved = owner ? loadStoredMatch(owner) : null;
  useGameStore.setState({ ...useGameStore.getInitialState(), connectionState: nakama.getConnectionState(),
    lastMatchId: saved?.matchId || null, lastMatchToken: saved?.token || null,
    lastMatchMetadata: saved?.metadata || null, lastMatchUserId: saved?.userId || null });
  restorePendingMatchResults(owner);
}

useAuthStore.subscribe((state, previous) => {
  if (state.user?.userId !== previous.user?.userId || state.isAuthenticated !== previous.isAuthenticated) {
    resetGameSession(state.isAuthenticated ? state.user?.userId || null : null);
  }
});

restorePendingMatchResults(getSessionUserId());
