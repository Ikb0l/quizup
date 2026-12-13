import type { SeasonMatchPublic, SeasonMatchResult } from '../types/seasons';
import type { QuestionImage } from '../types/game';
// Nakama client singleton for Beneficial Knowledge
import { Client, Session, type Socket } from '@heroiclabs/nakama-js';
import { installNakamaSessionDecoder } from '../../../../lib/nakamaSession';
import type { QuestionType } from '../types/game';
import type { CommunityImage } from '../types/community';

installNakamaSessionDecoder(Session);

// Proxy mode: when enabled, connect to same origin (for tunnel/reverse proxy setups)
const USE_PROXY = import.meta.env.VITE_USE_PROXY === 'true';

const NAKAMA_HOST = USE_PROXY ? window.location.hostname : (import.meta.env.VITE_NAKAMA_HOST || 'localhost');
const NAKAMA_PORT = USE_PROXY ? (window.location.port || (window.location.protocol === 'https:' ? '443' : '80')) : (import.meta.env.VITE_NAKAMA_PORT || '7350');
const NAKAMA_KEY = import.meta.env.VITE_NAKAMA_KEY || '';
const NAKAMA_SSL = USE_PROXY ? window.location.protocol === 'https:' : import.meta.env.VITE_NAKAMA_SSL === 'true';

if (!NAKAMA_KEY) {
  throw new Error('VITE_NAKAMA_KEY environment variable is required.');
}

type TelegramInitUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
};

const parseTelegramUser = (initData: string): TelegramInitUser | null => {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const userJson = params.get('user');
  if (!userJson) return null;
  try {
    // URLSearchParams already decodes values; decoding again can throw on valid '%' chars.
    const user = JSON.parse(userJson) as TelegramInitUser;
    return user && typeof user.id === 'number' ? user : null;
  } catch {
    return null;
  }
};

const safeParseJson = <T>(value: string, context: string): T => {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new Error(`${context} JSON parse failed`);
  }
};

export function isAuthenticationRejected(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('status' in error)) return false;
  return error.status === 401 || error.status === 403;
}

// WebSocket OpCodes (must match server)
export const OpCode = {
  // Server -> Client
  PLAYER_JOINED: 1,
  MATCH_STARTING: 2,
  PLAYER_LEFT: 3,
  QUESTION: 20,
  ANSWER_REVEAL: 21,
  MATCH_REVIEW: 22,
  ROUND_INTRO: 23,
  MEDIA_PREFLIGHT: 24,
  MATCH_END: 30,
  OPPONENT_ANSWERED: 11,
  TIME_SYNC_RESPONSE: 13,
  REMATCH_REQUESTED: 41,
  REMATCH_MATCH_CREATED: 42,
  REMATCH_FAILED: 43,

  // Client -> Server
  SUBMIT_ANSWER: 10,
  MEDIA_READINESS: 24,
  TIME_SYNC_REQUEST: 12,
  SURRENDER: 14,
  REMATCH_REQUEST: 40,
} as const;

export interface MatchData {
  matchId: string;
  category: string;
  players: Array<{
    userId?: string;
    username?: string;
    oderId?: string;
    odername?: string;
    mmr: number;
  }>;
}

export interface MatchRatingPolicyData {
  version: number;
  mode: 'learning' | 'topic' | 'global';
  category: string;
  global: boolean;
  topic: boolean;
  seasonId: string;
  formulaVersion: string;
}

export interface MatchStageData {
  season?: SeasonMatchPublic | null;
  ratingPolicy?: MatchRatingPolicyData | null;
  regulationQuestions?: number;
  overtimeEnabled?: boolean;
  stage?: 'regulation' | 'overtime';
  overtimeBlock?: number;
  blockQuestionNumber?: number;
  blockLength?: number;
  absoluteQuestionNumber?: number;
  lastQuestionOfStage?: boolean;
  tiebreakRequired?: boolean;
  authoritativeSnapshot?: boolean;
  mode?: MatchMode;
}

export interface MatchCountdownData extends MatchStageData {
  countdown: number;
  category: string;
  parentCategory?: string | null;
  matchPacing?: MatchPacingData | null;
  serverTimeMs?: number;
  startsAtMs?: number;
  endsAtMs?: number;
}

export interface RoundIntroData extends MatchStageData {
  confirmedStreaks?: Record<string, number>;
  questionNumber: number;
  totalQuestions: number;
  category: string;
  matchPacing?: MatchPacingData | null;
  serverTimeMs: number;
  startsAtMs: number;
  endsAtMs: number;
  scores: Record<string, number>;
}

export interface MediaPreflightData {
  questionNumber: number;
  questionId: string;
  imageId: string;
  waitLimitMs: number;
}

export interface QuestionData extends MatchStageData {
  confirmedStreaks?: Record<string, number>;
  questionNumber: number;
  totalQuestions: number;
  category?: string;
  matchPacing?: MatchPacingData | null;
  question: {
    id: string;
    text: string;
    options: string[];
    difficulty: string;
    type?: QuestionType;
    passage?: string;
    image?: QuestionImage | null;
  };
  timeLimit: number;
  timeLimitMs: number;
  questionStartTimeMs: number;
  questionShownAtMs?: number;
  answersOpenAtMs?: number;
  answerDeadlineMs?: number;
  answersAvailable?: boolean;
  serverTimeMs: number;
  scores: Record<string, number>;
  answeredBy?: Record<string, boolean>;
  authoritativeSnapshot?: boolean;
}

export interface TimeSyncData {
  clientTimeMs: number;
  serverReceiveTimeMs: number;
  serverSendTimeMs: number;
}

export interface AnswerRevealData extends MatchStageData {
  revealEndsAtMs?: number;
  matchId?: string;
  questionNumber?: number;
  category?: string;
  matchPacing?: MatchPacingData | null;
  correctIndex: number;
  explanation: string;
  playerResults: Record<string, {
    answerIndex: number | null;
    correct: boolean;
    scoreGained: number;
    scoreBreakdown?: import('../../lib/gameplay/matchFeedback').ScoreBreakdown;
    flagged?: string;
    totalScore: number;
    streak: number;
    timeMs: number | null;
  }>;
}

export interface MatchReviewItem {
  blockLength?: number;
  timeLimitMs?: number;
  questionId?: string;
  passage?: string;
  image?: QuestionImage | null;
  questionNumber: number;
  questionText: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  myAnswerIndex: number | null;
  myCorrect: boolean;
  myTimeMs: number | null;
  myScoreBreakdown?: import('../../lib/gameplay/matchFeedback').ScoreBreakdown;
  myScoreGained?: number;
  myStreak?: number;
  opponentScoreGained?: number;
  opponentAnswerIndex: number | null;
  opponentCorrect: boolean;
}

export interface MatchReviewData {
  matchId: string;
  userId: string;
  questions: MatchReviewItem[];
}

export interface MatchPacingData {
  feedback?: import('../../lib/gameplay/matchFeedback').FeedbackSnapshot;
  preset?: string;
  countdownSeconds?: number;
  revealDelayMs?: number;
  questionReadMs?: number;
  roundIntroMs?: number;
  revealSuspenseMs?: number;
  revealRevealMs?: number;
  revealEffectsMs?: number;
  revealScoresMs?: number;
  roundPulseEnabled?: boolean;
  roundPulseStartDelayMs?: number;
  roundPulseCompleteDelayMs?: number;
}

export interface MatchEndData extends Omit<MatchStageData, 'season'> {
  rankedAdmissionError?: { retryable: boolean };
  season?: SeasonMatchResult | null;
  matchId?: string;
  resultRevision?: number;
  ratingPending?: boolean;
  rematchAvailable?: boolean;
  rematchExpiresAt?: number;
  winnerId: string | null;
  finalScores: Record<string, number>;
  mmrChanges: Record<string, {
    oldMmr: number;
    newMmr: number;
    change: number;
    newRankTier: string;
  }>;
  playerStats: Record<string, {
    correctAnswers: number;
    totalAnswers: number;
    averageTime: number;
  }>;
  category?: string;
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

export interface TelegramAuthResponse {
  userId: string;
  username: string;
  created: boolean;
  telegramId: number;
  displayName: string;
  photoUrl: string;
  profile: {
    mmr: number;
    rd?: number;
    volatility?: number;
    gamesPlayed: number;
    wins: number;
    losses?: number;
    draws?: number;
    rankTier: string;
    peakMmr?: number;
  };
}

export interface TelegramLoginPayload {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}

interface TelegramWebLoginResponse {
  success: boolean;
  authToken?: string;
  sessionToken?: string;
  sessionExpiresAt?: string;
  telegramId?: number;
  error?: string;
}

export interface WebAuthResponse {
  success: boolean;
  userId?: string;
  username?: string;
  displayName?: string;
  authToken?: string;
  sessionToken?: string;
  sessionExpiresAt?: string;
  globalMmr?: {
    mmr: number;
    gamesPlayed: number;
    wins: number;
    losses: number;
    draws: number;
    rankTier: string;
    peakMmr: number;
    rd?: number;
    volatility?: number;
  };
  referralCode?: string;
  error?: string;
}

export interface BridgeAuthPayload {
  bridgeUserId: string;
  bridgeToken?: string;
  displayName?: string;
  bridgeDisplayName?: string;
}

export interface ReferralCodeInfo {
  code: string;
  maxUses: number;
  currentUses: number;
  isActive: boolean;
  createdAt: string;
}

type ProfileResponse = {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  globalMmr: {
    mmr: number;
    gamesPlayed: number;
    wins: number;
    losses: number;
    draws: number;
    rankTier: string;
    peakMmr: number;
  };
};

export interface MatchmakerTicket {
  ticket: string;
}

export type QueueRatingMode = 'learning' | 'topic' | 'global';
export interface MatchmakingSearch {
  searchId?: string; matchId?: string; mode?: QueueRatingMode; topics?: string[]; startedAt?: number;
}

export interface MatchmakerMatched {
  ticket?: string;
  matchId: string;
  token: string;
  users: Array<{
    presence: {
      userId: string;
      sessionId: string;
      username: string;
    };
    partyId?: string;
    stringProperties?: Record<string, string>;
    numericProperties?: Record<string, number>;
  }>;
}

export interface MatchConductData {
  matchId: string; rated: boolean; serverTimeMs: number; connected: boolean;
  reconnectRemainingMs: number; afkWarning: boolean; nextCooldownSeconds: number; phase: string;
}
type MatchEventCallback = {
  onMatchConduct?: (data: MatchConductData) => void;
  onPlayerJoined?: (data: { season?: SeasonMatchPublic | null; mode?: MatchMode; category?: string; parentCategory?: string | null; players: Array<{ userId?: string; oderId?: string; username: string; mmr: number; rankTier: string; connected?: boolean; avatarUrl?: string; customCoverUrl?: string; countryCode?: string | null; isBot?: boolean }> }) => void;
  onMatchStarting?: (data: MatchCountdownData) => void;
  onPlayerLeft?: (data: { userId: string }) => void;
  onQuestion?: (data: QuestionData) => void;
  onRoundIntro?: (data: RoundIntroData) => void;
  onMediaPreflight?: (data: MediaPreflightData) => void;
  onOpponentAnswered?: (data: { userId: string; questionNumber?: number }) => void;
  onAnswerReveal?: (data: AnswerRevealData) => void;
  onMatchEnd?: (data: MatchEndData) => void;
  onMatchReview?: (data: MatchReviewData) => void;
  onMatchmakerMatched?: (data: MatchmakerMatched) => void;
  onTimeSync?: (data: TimeSyncData) => void;
  onRematchRequested?: (data: { requesterId: string; requesterUsername: string }) => void;
  onRematchMatchCreated?: (data: { matchId: string; category: string }) => void;
  onRematchFailed?: (data: { error?: string; reason?: string }) => void;
  onDisconnect?: () => void;
  onReconnecting?: (attempt: number, maxAttempts: number) => void;
  onReconnected?: () => void;
  onReconnectFailed?: () => void;
  onError?: (error: Error) => void;
};

// Presence update for friend status
export interface PresenceUpdate {
  userId: string;
  username: string;
  online: boolean;
  statusMessage?: string;
}

// Challenge notification from a friend
export interface ChallengeNotification {
  challengeId: string;
  fromUserId: string;
  fromUsername: string;
  fromDisplayName: string;
  fromAvatarUrl?: string;
  category?: string;
  expiresAt: number;
}

type SocialEventCallback = {
  onChatChanged?: (event: { peerId: string; messageId: string | null; alert: boolean }) => void;
  onPresenceUpdate?: (updates: PresenceUpdate[]) => void;
  onChallenge?: (challenge: ChallengeNotification) => void;
  onChallengeAccepted?: (data: { challengeId: string; matchId: string }) => void;
  onChallengeDeclined?: (data: { challengeId: string }) => void;
  onChallengeExpired?: (data: { challengeId: string }) => void;
  onNotification?: (notification: { id: string; type: string; content: Record<string, unknown>; createdAt?: string }) => void;
};

export type MatchMode = 'ranked' | 'practice' | 'tournament' | 'challenge' | 'bot';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

class NakamaClient {
  private static instance: NakamaClient;
  private client: Client;
  private socket: Socket | null = null;
  private socketSession: Session | null = null;
  private connectionAttempt: { session: Session; promise: Promise<Socket> } | null = null;
  private session: Session | null = null;
  private authGeneration = 0;
  private currentMatchId: string | null = null;
  private joiningMatchId: string | null = null;
  private currentMatchToken: string | null = null;
  private currentMatchMetadata: Record<string, unknown> | null = null;
  private currentMatchmakerTicket: string | null = null;
  private matchmakingGeneration = 0;
  private logicalSearchId: string | null = null;
  private logicalSearchOwner: string | null = null;
  private searchPredecessors: string[] = [];
  private ticketRemovalAttempts = new Map<string, number>();
  private matchmakingOperation: { generation: number; socket: Socket; ticket: string | null;
    pending: Array<{ ticket: string; data: MatchmakerMatched }> } | null = null;
  private abandonedMatchmakerTickets = new Map<string, Socket>();
  private matchMembershipValid = false;
  private matchJoinGeneration = 0;
  private refreshAttempt: Promise<boolean> | null = null;
  private eventCallbacks: MatchEventCallback = {};
  private socialCallbacks: SocialEventCallback = {};
  private reconnecting = false;
  private connectionState: ConnectionState = 'disconnected';
  private connectionStateListeners: Array<(state: ConnectionState) => void> = [];
  private maxReconnectAttempts = 5;
  private reconnectBaseDelay = 1000;
  private followedUserIds: Set<string> = new Set();
  private presenceSessions = new Map<string, Map<string, string>>();
  private pendingPresenceSnapshots = new Map<string, {
    token: number;
    events: Array<{ join: boolean; sessionId: string; username: string }>;
  }>();
  private presenceSnapshotToken = 0;
  private suppressDisconnectHandler = false;

  private constructor() {
    this.client = new Client(
      NAKAMA_KEY,
      NAKAMA_HOST,
      NAKAMA_PORT,
      NAKAMA_SSL
    );
  }

  private async adoptSession(promise: Promise<Session>, generation: number): Promise<Session> {
    const session = await promise;
    if (generation !== this.authGeneration) throw new Error('Authentication superseded');
    this.session = session;
    return session;
  }

  static getInstance(): NakamaClient {
    if (!NakamaClient.instance) {
      NakamaClient.instance = new NakamaClient();
    }
    return NakamaClient.instance;
  }

  private disposeSocketSilently(): void {
    this.matchMembershipValid = false;
    this.presenceSessions.clear();
    this.pendingPresenceSnapshots.clear();
    if (!this.socket) {
      return;
    }
    if (this.matchmakingOperation?.socket === this.socket) this.matchmakingOperation = null;
    this.currentMatchmakerTicket = null;
    for (const [ticket, owner] of this.abandonedMatchmakerTickets) {
      if (owner === this.socket) {
        this.abandonedMatchmakerTickets.delete(ticket);
        this.ticketRemovalAttempts.delete(ticket);
      }
    }

    try {
      this.suppressDisconnectHandler = true;
      this.socket.ondisconnect = () => undefined;
      this.socket.onerror = () => undefined;
      this.socket.onmatchdata = () => undefined;
      this.socket.onmatchpresence = () => undefined;
      this.socket.onstatuspresence = () => undefined;
      this.socket.onnotification = () => undefined;
      this.socket.onmatchmakermatched = () => undefined;
      this.socket.disconnect(false);
    } catch {
      // Ignore best-effort socket disposal errors.
    } finally {
      this.socket = null;
      this.socketSession = null;
      this.suppressDisconnectHandler = false;
    }
  }

  getClient(): Client {
    return this.client;
  }

  getSession(): Session | null {
    return this.session;
  }

  getSocket(): Socket | null {
    return this.socket;
  }

  isAuthenticated(): boolean {
    return !!this.session && !this.session.isexpired(Date.now() / 1000);
  }

  // Response from telegram_auth RPC
  private authResponse: TelegramAuthResponse | null = null;

  async authenticateWithTelegram(initData: string): Promise<TelegramAuthResponse> {
    const generation = ++this.authGeneration;
    const telegramUser = parseTelegramUser(initData);
    if (!telegramUser?.id) {
      throw new Error('Invalid Telegram initData');
    }

    const telegramId = 'telegram_' + telegramUser.id.toString();
    const session = await this.adoptSession(this.client.authenticateCustom(telegramId, true, undefined, { initData }), generation);

    let profile: ProfileResponse;

    try {
      profile = await this.rpc<ProfileResponse>('get_profile');
    } catch (error) {
      if (generation === this.authGeneration && this.session === session) this.session = null;
      throw error;
    }
    if (generation !== this.authGeneration) throw new Error('Authentication superseded');

    const authResult: TelegramAuthResponse = {
      userId: profile.userId || session.user_id || '',
      username: profile.username || session.username || '',
      created: session.created,
      telegramId: telegramUser.id,
      displayName: profile.displayName || profile.username || session.username || '',
      photoUrl: profile.avatarUrl || '',
      profile: {
        mmr: profile.globalMmr.mmr,
        gamesPlayed: profile.globalMmr.gamesPlayed,
        wins: profile.globalMmr.wins,
        losses: profile.globalMmr.losses || 0,
        draws: profile.globalMmr.draws || 0,
        rankTier: profile.globalMmr.rankTier,
        peakMmr: profile.globalMmr.peakMmr ?? profile.globalMmr.mmr,
      },
    };

    this.saveTelegramWebSession(telegramUser.id);
    this.authResponse = authResult;
    return authResult;
  }

  async authenticateWithTelegramLogin(payload: TelegramLoginPayload): Promise<TelegramAuthResponse> {
    const generation = ++this.authGeneration;
    let response;
    try {
      response = await this.client.rpc(
        await this.getOrCreateAnonSession(),
        'telegram_web_login',
        payload
      );
    } catch (error) {
      throw await this.toRpcError(error, 'telegram_web_login');
    }

    let result: TelegramWebLoginResponse;
    if (typeof response.payload === 'string') {
      result = safeParseJson<TelegramWebLoginResponse>(response.payload, 'rpc:telegram_web_login');
    } else {
      result = response.payload as TelegramWebLoginResponse;
    }

    if (!result.success) {
      throw new Error(result.error || 'Telegram login failed');
    }

    if (!result.authToken || !result.sessionToken || !result.telegramId) {
      throw new Error('Telegram login failed');
    }

    const session = await this.adoptSession(this.client.authenticateCustom(
      result.authToken,
      true,
      undefined,
      { telegramSessionToken: result.sessionToken }
    ), generation);

    let profile: ProfileResponse;
    try {
      profile = await this.rpc<ProfileResponse>('get_profile');
    } catch (error) {
      if (generation === this.authGeneration && this.session === session) this.session = null;
      throw error;
    }
    if (generation !== this.authGeneration) throw new Error('Authentication superseded');

    this.saveTelegramWebSession(result.telegramId);

    const authResult: TelegramAuthResponse = {
      userId: profile.userId || session.user_id || '',
      username: profile.username || session.username || '',
      created: session.created,
      telegramId: result.telegramId,
      displayName: profile.displayName || profile.username || session.username || '',
      photoUrl: profile.avatarUrl || '',
      profile: {
        mmr: profile.globalMmr.mmr,
        gamesPlayed: profile.globalMmr.gamesPlayed,
        wins: profile.globalMmr.wins,
        losses: profile.globalMmr.losses || 0,
        draws: profile.globalMmr.draws || 0,
        rankTier: profile.globalMmr.rankTier,
        peakMmr: profile.globalMmr.peakMmr ?? profile.globalMmr.mmr,
      },
    };

    this.authResponse = authResult;
    return authResult;
  }

  private async toRpcError(error: unknown, rpcId: string): Promise<Error> {
    if (error instanceof Response) {
      let message = `RPC ${rpcId} failed (${error.status})`;
      try {
        const text = await error.text();
        if (text) {
          const parsed = safeParseJson<{ message?: string; error?: string }>(text, `rpc:${rpcId}:error`);
          message = parsed.message || parsed.error || text || message;
        }
      } catch {
        // Keep fallback message
      }
      return Object.assign(new Error(message), { status: error.status });
    }

    if (error instanceof Error) {
      return error;
    }

    if (error && typeof error === 'object' && 'message' in error && typeof (error as { message?: unknown }).message === 'string') {
      return new Error((error as { message: string }).message);
    }

    return new Error(`RPC ${rpcId} failed`);
  }

  getAuthResponse(): TelegramAuthResponse | null {
    return this.authResponse;
  }

  async connect(): Promise<Socket> {
    if (this.session?.isexpired(Date.now() / 1000) && !(await this.tryRefreshSession())) {
      throw new Error('Session expired. Please sign in again.');
    }
    const session = this.session;
    if (!session) {
      throw new Error('Must authenticate before connecting socket');
    }
    if (this.socket && this.socketSession === session && this.connectionState === 'connected') {
      return this.socket;
    }
    if (this.connectionAttempt?.session === session) return this.connectionAttempt.promise;

    // Session restoration and a visible Rejoin action can arrive together.
    // Publish the attempt before opening the socket so both await one handshake.
    const attempt = { session, promise: Promise.resolve().then(() => this.connectSocket(session)) };
    this.connectionAttempt = attempt;
    try {
      return await attempt.promise;
    } finally {
      if (this.connectionAttempt === attempt) this.connectionAttempt = null;
    }
  }

  private async connectSocket(session: Session): Promise<Socket> {
    if (this.session !== session) throw new Error('Socket connection was cancelled');

    if (this.socket) {
      this.disposeSocketSilently();
    }

    const socket = this.client.createSocket(NAKAMA_SSL, false);
    this.socket = socket;
    this.socketSession = session;
    this.setConnectionState('connecting');

    try {
      await socket.connect(session, true);
      if (this.socket !== socket || this.session !== session) {
        throw new Error('Socket connection was cancelled');
      }
    } catch (error) {
      if (this.socket === socket) {
        this.disposeSocketSilently();
        this.setConnectionState('disconnected');
      }
      throw error;
    }

    // Set up event handlers
    this.socket.ondisconnect = () => {
      if (this.suppressDisconnectHandler) {
        return;
      }
      this.matchMembershipValid = false;
      this.setConnectionState('disconnected');
      this.eventCallbacks.onDisconnect?.();
      this.handleDisconnect();
    };

    this.socket.onerror = (error) => {
      this.eventCallbacks.onError?.(new Error(String(error)));
    };

    this.socket.onmatchdata = (matchData) => {
      this.handleMatchData(matchData);
    };

    this.socket.onmatchpresence = () => {
      // Match presence update handled
    };

    // Handle status presence updates (friend online/offline)
    this.socket.onstatuspresence = (statusPresence) => {
      if (this.socket !== socket) return;
      for (const presence of statusPresence.joins || []) {
        this.receivePresenceEvent(presence.user_id, presence.session_id, presence.username, true);
      }
      for (const presence of statusPresence.leaves || []) {
        this.receivePresenceEvent(presence.user_id, presence.session_id, presence.username, false);
      }
    };

    // Handle notifications (friend challenges, etc.)
    this.socket.onnotification = (notification) => {
      if (this.socket !== socket || this.session !== session) return;

      // Parse notification content
      let content: Record<string, unknown> = {};
      try {
        content = typeof notification.content === 'string'
          ? JSON.parse(notification.content)
          : notification.content as Record<string, unknown>;
      } catch {
        content = {};
      }

      if (notification.code === 130 && content.type === 'progression_changed') {
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('progression:changed', { detail: content }));
        return;
      }
      // Handle friend challenge notification
      if (notification.code === 120 && content.type === 'chat_changed') {
        this.socialCallbacks.onChatChanged?.({ peerId: String(content.peerId || ''),
          messageId: typeof content.messageId === 'string' ? content.messageId : null, alert: content.alert === true });
        return;
      }
      if (notification.code === 100) { // Custom code for challenges
        const rawChallengeId = (content.challengeId as string | number | undefined) ?? notification.id ?? '';
        const challengeId = typeof rawChallengeId === 'string' ? rawChallengeId : String(rawChallengeId);
        const serverExpiresAt = Number(content.expiresAt);
        const expiresAtMs = Number.isFinite(serverExpiresAt) && serverExpiresAt > 0
          ? serverExpiresAt : Date.now();
        if (expiresAtMs <= Date.now()) return;

        const challenge: ChallengeNotification = {
          challengeId,
          fromUserId: (content.fromUserId as string) || '',
          fromUsername: (content.fromUsername as string) || '',
          fromDisplayName: (content.fromDisplayName as string) || (content.fromUsername as string) || '',
          fromAvatarUrl: content.fromAvatarUrl as string | undefined,
          category: content.category as string | undefined,
          expiresAt: expiresAtMs,
        };
        this.socialCallbacks.onChallenge?.(challenge);
      } else if (notification.code === 101) { // Challenge accepted
        this.socialCallbacks.onChallengeAccepted?.({
          challengeId: content.challengeId as string,
          matchId: content.matchId as string,
        });
      } else if (notification.code === 102) { // Challenge declined
        this.socialCallbacks.onChallengeDeclined?.({
          challengeId: content.challengeId as string,
        });
      } else if (notification.code === 103) { // Challenge expired
        this.socialCallbacks.onChallengeExpired?.({
          challengeId: content.challengeId as string,
        });
      }

      const notificationType = (content.type as string) || notification.subject || 'unknown';
      if (notificationType.startsWith('season_') && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('season:changed', { detail: content }));
      // General notification callback
      this.socialCallbacks.onNotification?.({
        id: notification.id || '',
        type: notificationType,
        content,
        createdAt: notification.create_time,
      });
    };

    // Handle matchmaker matched event
    this.socket.onmatchmakermatched = (matched) => {
      if (socket !== this.socket) return;
      const ticket = (matched as typeof matched & { ticket?: string }).ticket;
      if (ticket) this.abandonedMatchmakerTickets.delete(ticket);
      const operation = this.matchmakingOperation;
      if (!ticket || !operation || operation.socket !== socket) return;

      const matchData: MatchmakerMatched = {
        ticket,
        matchId: matched.match_id || '',
        token: matched.token || '',
        users: (matched.users || []).map((u: { presence: { user_id: string; session_id: string; username: string }; party_id?: string; string_properties?: Record<string, string>; numeric_properties?: Record<string, number> }) => ({
          presence: {
            userId: u.presence.user_id,
            sessionId: u.presence.session_id,
            username: u.presence.username,
          },
          partyId: u.party_id,
          stringProperties: u.string_properties,
          numericProperties: u.numeric_properties,
        })),
      };

      if (!operation.ticket) {
        if (operation.pending.length < 8) operation.pending.push({ ticket, data: matchData });
        return;
      }
      if (operation.ticket !== ticket) return;
      this.matchmakingOperation = null;
      this.currentMatchmakerTicket = null;
      this.eventCallbacks.onMatchmakerMatched?.(matchData);
    };

    this.setConnectionState('connected');
    return socket;
  }

  private handleMatchData(matchData: { match_id: string; op_code: number; data: Uint8Array }) {
    if (matchData.match_id !== (this.joiningMatchId || this.currentMatchId)) return;
    try {
      const dataString = new TextDecoder().decode(matchData.data);
      const data = JSON.parse(dataString);

      switch (matchData.op_code) {
        case 26:
          this.eventCallbacks.onMatchConduct?.(data);
          break;
        case OpCode.PLAYER_JOINED:
          this.eventCallbacks.onPlayerJoined?.(data);
          break;
        case OpCode.MATCH_STARTING:
          this.eventCallbacks.onMatchStarting?.(data);
          break;
        case OpCode.PLAYER_LEFT:
          this.eventCallbacks.onPlayerLeft?.(data);
          break;
        case OpCode.ROUND_INTRO:
          this.eventCallbacks.onRoundIntro?.(data);
          break;
        case OpCode.MEDIA_PREFLIGHT:
          this.eventCallbacks.onMediaPreflight?.(data);
          break;
        case OpCode.QUESTION:
          this.eventCallbacks.onQuestion?.(data);
          break;
        case OpCode.OPPONENT_ANSWERED:
          this.eventCallbacks.onOpponentAnswered?.(data);
          break;
        case OpCode.ANSWER_REVEAL:
          this.eventCallbacks.onAnswerReveal?.(data);
          break;
        case OpCode.TIME_SYNC_RESPONSE:
          this.eventCallbacks.onTimeSync?.(data);
          break;
        case OpCode.MATCH_REVIEW:
          this.eventCallbacks.onMatchReview?.(data);
          break;
        case OpCode.MATCH_END:
          this.eventCallbacks.onMatchEnd?.(data);
          break;
        case OpCode.REMATCH_REQUESTED:
          this.eventCallbacks.onRematchRequested?.(data);
          break;
        case OpCode.REMATCH_MATCH_CREATED:
          this.eventCallbacks.onRematchMatchCreated?.(data);
          break;
        case OpCode.REMATCH_FAILED:
          this.eventCallbacks.onRematchFailed?.(data);
          break;
        default:
          // Unknown op code - ignore
          break;
      }
    } catch {
      // Error processing match data - ignore
    }
  }

  private async handleDisconnect(): Promise<void> {
    if (this.reconnecting) return;
    this.reconnecting = true;
    this.setConnectionState('reconnecting');

    let retryCount = 0;
    let delay = this.reconnectBaseDelay;

    while (this.reconnecting && retryCount < this.maxReconnectAttempts) {
      retryCount++;
      this.eventCallbacks.onReconnecting?.(retryCount, this.maxReconnectAttempts);

      try {
        await new Promise(resolve => setTimeout(resolve, delay));
        if (!this.reconnecting) {
          return;
        }

        await this.connect();
        if (!this.reconnecting) return;
        if (this.currentMatchId) {
          try {
            await this.joinMatch(this.currentMatchId, this.currentMatchToken || undefined,
              this.currentMatchMetadata || undefined);
          } catch (error) {
            // A live transport can outlast the match runtime. Let the game store
            // query the durable result and show the actual membership outcome.
            console.warn('Transport restored, but match rejoin failed', error);
          }
        }
        this.reconnecting = false;
        this.setConnectionState('connected');
        await this.reFollowUsers().catch((error) => console.warn('Presence restoration failed', error));
        this.eventCallbacks.onReconnected?.();
        return;
      } catch {
        delay = Math.min(delay * 2, 30000); // Cap at 30 seconds
      }
    }
    this.reconnecting = false;
    this.setConnectionState('disconnected');
    this.eventCallbacks.onReconnectFailed?.();
  }

  private setConnectionState(state: ConnectionState): void {
    if (this.connectionState !== state) {
      this.connectionState = state;
      this.connectionStateListeners.forEach(listener => listener(state));
    }
  }

  getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  onConnectionStateChange(listener: (state: ConnectionState) => void): () => void {
    this.connectionStateListeners.push(listener);
    return () => {
      const index = this.connectionStateListeners.indexOf(listener);
      if (index > -1) {
        this.connectionStateListeners.splice(index, 1);
      }
    };
  }

  setMatchEventCallbacks(callbacks: MatchEventCallback): void {
    this.eventCallbacks = callbacks;
  }

  clearMatchEventCallbacks(): void {
    this.eventCallbacks = {};
  }

  // Social event callbacks
  setSocialEventCallbacks(callbacks: SocialEventCallback): void {
    // Merge to avoid one feature overwriting another's callbacks.
    this.socialCallbacks = { ...this.socialCallbacks, ...callbacks };
  }

  clearSocialEventCallbacks(): void {
    this.socialCallbacks = {};
  }

  private emitPresence(userId: string): void {
    if (!this.followedUserIds.has(userId)) return;
    const sessions = this.presenceSessions.get(userId);
    this.socialCallbacks.onPresenceUpdate?.([{
      userId,
      username: sessions?.values().next().value || '',
      online: !!sessions?.size,
    }]);
  }

  private applyPresenceEvent(userId: string, sessionId: string, username: string, join: boolean): void {
    if (!this.followedUserIds.has(userId) || !sessionId) return;
    let sessions = this.presenceSessions.get(userId);
    if (!sessions) {
      sessions = new Map();
      this.presenceSessions.set(userId, sessions);
    }
    if (join) {
      if (sessions.has(sessionId)) return;
      sessions.set(sessionId, username);
    } else {
      if (!sessions.delete(sessionId)) return;
    }
    this.emitPresence(userId);
  }

  private receivePresenceEvent(userId: string, sessionId: string, username: string, join: boolean): void {
    if (!this.followedUserIds.has(userId)) return;
    const pending = this.pendingPresenceSnapshots.get(userId);
    if (pending) {
      pending.events.push({ join, sessionId, username });
      return;
    }
    this.applyPresenceEvent(userId, sessionId, username, join);
  }

  // Follow users for presence updates
  async followUsers(userIds: string[]): Promise<void> {
    const socket = this.socket;
    if (!socket) {
      throw new Error('Socket not connected');
    }

    if (userIds.length === 0) return;
    const token = ++this.presenceSnapshotToken;
    for (const id of userIds) {
      this.followedUserIds.add(id);
      this.pendingPresenceSnapshots.set(id, { token, events: [] });
    }
    try {
      const snapshot = await socket.followUsers(userIds);
      if (this.socket !== socket) return;
      for (const id of userIds) {
        const pending = this.pendingPresenceSnapshots.get(id);
        if (pending?.token !== token || !this.followedUserIds.has(id)) continue;
        this.pendingPresenceSnapshots.delete(id);
        const sessions = new Map<string, string>();
        for (const presence of snapshot.presences || []) {
          if (presence.user_id === id) sessions.set(presence.session_id, presence.username);
        }
        this.presenceSessions.set(id, sessions);
        for (const event of pending.events) {
          this.applyPresenceEvent(id, event.sessionId, event.username, event.join);
        }
        this.emitPresence(id);
      }
    } catch (error) {
      for (const id of userIds) {
        const pending = this.pendingPresenceSnapshots.get(id);
        if (pending?.token !== token) continue;
        this.pendingPresenceSnapshots.delete(id);
        for (const event of pending.events) {
          this.applyPresenceEvent(id, event.sessionId, event.username, event.join);
        }
      }
      throw error;
    }
  }

  // Unfollow users (stop receiving presence updates)
  async unfollowUsers(userIds: string[]): Promise<void> {
    if (userIds.length === 0) return;

    // Always remove from local tracking even if socket call fails
    // This prevents memory leaks in the followedUserIds Set
    userIds.forEach(id => {
      this.followedUserIds.delete(id);
      this.presenceSessions.delete(id);
      this.pendingPresenceSnapshots.delete(id);
    });

    if (!this.socket) {
      // Socket not connected - just clean up local state
      return;
    }

    try {
      await this.socket.unfollowUsers(userIds);
    } catch (error) {
      // Socket call failed but local state is already cleaned up
      console.warn('Failed to unfollow users on socket:', error);
    }
  }

  // Get currently followed user IDs
  getFollowedUserIds(): string[] {
    return Array.from(this.followedUserIds);
  }

  // Re-follow all users after reconnection
  private async reFollowUsers(): Promise<void> {
    if (this.followedUserIds.size > 0 && this.socket) {
      await this.followUsers(Array.from(this.followedUserIds));
    }
  }

  // Accept a friend challenge
  async acceptChallenge(challengeId: string): Promise<{ matchId?: string; success?: boolean; reason?: string }> {
    const response = await this.rpc<{ matchId?: string; success?: boolean; reason?: string }>('accept_challenge', { challengeId });
    return response;
  }

  // Decline a friend challenge
  async declineChallenge(challengeId: string): Promise<void> {
    await this.rpc('decline_challenge', { challengeId });
  }

  private rememberSearch(id: string | null, owner: string | null, previous: string[] = []): void {
    this.logicalSearchId = id;
    this.logicalSearchOwner = id ? owner : null;
    this.searchPredecessors = id ? previous : [];
    if (!owner) return;
    try {
      if (id) sessionStorage.setItem('iqb:search:' + owner, JSON.stringify({ id, previous: this.searchPredecessors }));
      else sessionStorage.removeItem('iqb:search:' + owner);
    } catch { /* Storage can be unavailable in private webviews. */ }
  }

  private restoreSearch(): void {
    const owner = this.session?.user_id;
    if (!owner || (this.logicalSearchId && this.logicalSearchOwner === owner)) return;
    let id: string | null = null, previous: string[] = [];
    try {
      const saved = sessionStorage.getItem('iqb:search:' + owner);
      if (saved?.startsWith('{')) {
        const value = JSON.parse(saved);
        id = typeof value.id === 'string' ? value.id : null;
        previous = Array.isArray(value.previous) ? value.previous.filter((item: unknown) =>
          typeof item === 'string' && /^[a-zA-Z0-9_-]{12,100}$/.test(item)).slice(0, 16) : [];
      } else id = saved;
    } catch { /* Memory-only session. */ }
    this.logicalSearchId = id && /^[a-zA-Z0-9_-]{12,100}$/.test(id) ? id : null;
    this.logicalSearchOwner = this.logicalSearchId ? owner : null;
    this.searchPredecessors = this.logicalSearchId ? previous : [];
  }

  async beginMatchmaking(parentCategory: string, subcategories: string[], allInCategory: boolean,
    ratingMode?: QueueRatingMode | null): Promise<MatchmakingSearch> {
    const generation = ++this.matchmakingGeneration;
    const owner = this.session?.user_id || null;
    this.restoreSearch();
    const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}_${generation}`;
    const replacesSearchId = this.logicalSearchId;
    const predecessors = Array.from(new Set([...this.searchPredecessors, ...(replacesSearchId ? [replacesSearchId] : [])]));
    if (predecessors.length > 16) throw new Error('Please cancel the previous search before trying again.');
    this.rememberSearch(id, owner, predecessors);
    const payload = {
      searchId: id, replacesSearchId, category: parentCategory, subcategories, allInCategory, ...(ratingMode ? { ratingMode } : {}),
    };
    const transient = (error: unknown) => /timed out|network|fetch|connection|offline/i.test(error instanceof Error ? error.message : String(error));
    let result: MatchmakingSearch;
    try {
      try { result = await this.rpc<MatchmakingSearch>('begin_matchmaking', payload); }
      catch (error) {
        if (!transient(error) || generation !== this.matchmakingGeneration || owner !== this.session?.user_id) throw error;
        // A lost begin acknowledgement must retry the same server identity.
        result = await this.rpc<MatchmakingSearch>('begin_matchmaking', payload);
      }
    } catch (error) {
      if (!transient(error) && generation === this.matchmakingGeneration && this.logicalSearchId === id) {
        this.rememberSearch(replacesSearchId, owner, predecessors.filter(previous => previous !== replacesSearchId));
      }
      throw error;
    }
    if (generation !== this.matchmakingGeneration || owner !== this.session?.user_id) {
      // Cancellation can precede the HTTP begin commit. Cancel again after its
      // acknowledgement, scoped to this identity, without touching a new search.
      if (owner === this.session?.user_id) {
        const cancelled = await this.rpc<{ matchId?: string }>('cancel_matchmaking', { searchId: id });
        if (cancelled.matchId) this.eventCallbacks.onMatchmakerMatched?.({ matchId: cancelled.matchId, token: '', users: [] });
      }
      throw new Error('Search superseded');
    }
    // Only a confirmed replacement proves its predecessors are no longer live.
    this.rememberSearch(result.matchId ? result.searchId || null : id, owner);
    return result;
  }

  async findMatch(
    parentCategory: string,
    _mmr?: number,
    _range?: number,
    _region?: string,
    subcategories?: string[],
    allInCategory: boolean = true
  ): Promise<MatchmakerTicket> {
    if (!this.socket) {
      throw new Error('Socket not connected');
    }
    if (!this.logicalSearchId) {
      const started = await this.beginMatchmaking(parentCategory, subcategories || [], allInCategory);
      if (started.matchId) {
        this.eventCallbacks.onMatchmakerMatched?.({ matchId: started.matchId, token: '', users: [] });
        return { ticket: '' };
      }
    }

    const generation = ++this.matchmakingGeneration;
    const socket = this.socket;
    const previousTicket = this.currentMatchmakerTicket;
    const operation = { generation, socket, ticket: null as string | null,
      pending: [] as Array<{ ticket: string; data: MatchmakerMatched }> };
    this.matchmakingOperation = operation;
    this.currentMatchmakerTicket = null;
    if (previousTicket) {
      await this.removeSearchTicket(socket, previousTicket);
    }
    await this.retryAbandonedSearchTickets();
    if (generation !== this.matchmakingGeneration) throw new Error('Search superseded');

    let ticket: MatchmakerTicket;
    try {
      ticket = await socket.addMatchmaker(
        '*', 2, 2,
        { search_id: this.logicalSearchId!, search_protocol: '2' },
        { search_generation: generation }
      );
    } catch (error) {
      if (this.matchmakingOperation === operation) this.matchmakingOperation = null;
      throw error;
    }

    if (generation !== this.matchmakingGeneration || socket !== this.socket) {
      await this.removeSearchTicket(socket, ticket.ticket);
      throw new Error('Search superseded');
    }
    operation.ticket = ticket.ticket;
    const earlyMatch = operation.pending.find((pending) => pending.ticket === ticket.ticket);
    if (earlyMatch) {
      this.matchmakingOperation = null;
      this.eventCallbacks.onMatchmakerMatched?.(earlyMatch.data);
      return { ticket: ticket.ticket };
    }
    this.currentMatchmakerTicket = ticket.ticket;

    return { ticket: ticket.ticket };
  }

  async startBotMatch(parentCategory: string, subcategories?: string[], allInCategory: boolean = true, startupOperationId?: string): Promise<string> {
    const normalizedSubcategories = Array.from(
      new Set((subcategories || []).map((sub) => sub.trim()).filter((sub) => sub.length > 0))
    );
    const isAllInCategory = allInCategory || normalizedSubcategories.length === 0;
    const payload: Record<string, unknown> = {
      parentCategory,
      allInCategory: isAllInCategory,
      subcategories: isAllInCategory ? [] : normalizedSubcategories,
      ...(startupOperationId ? { startupOperationId } : {}),
    };
    if (!isAllInCategory && normalizedSubcategories.length === 1) {
      payload.subcategory = normalizedSubcategories[0];
    }
    const response = await this.startSoloMatchRpc('start_bot_match', payload, startupOperationId);
    if (!response.matchId) {
      throw new Error('Failed to start bot match');
    }
    return response.matchId;
  }

  async startPracticeMatch(parentCategory: string, subcategories?: string[], allInCategory: boolean = true, startupOperationId?: string): Promise<string> {
    const normalizedSubcategories = Array.from(
      new Set((subcategories || []).map((sub) => sub.trim()).filter((sub) => sub.length > 0))
    );
    const isAllInCategory = allInCategory || normalizedSubcategories.length === 0;
    const payload: Record<string, unknown> = {
      parentCategory,
      allInCategory: isAllInCategory,
      subcategories: isAllInCategory ? [] : normalizedSubcategories,
      ...(startupOperationId ? { startupOperationId } : {}),
    };
    if (!isAllInCategory && normalizedSubcategories.length === 1) {
      payload.subcategory = normalizedSubcategories[0];
    }
    const response = await this.startSoloMatchRpc('start_practice_match', payload, startupOperationId);
    if (!response.matchId) {
      throw new Error('Failed to start practice match');
    }
    return response.matchId;
  }

  private async startSoloMatchRpc(rpcId: string, payload: Record<string, unknown>, startupOperationId?: string): Promise<{ matchId: string }> {
    const owner = this.session?.user_id;
    try {
      return await this.rpc<{ matchId: string }>(rpcId, payload);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!startupOperationId || !/timed out|network|fetch|connection|offline|unavailable/i.test(message)
          || owner !== this.session?.user_id) throw error;
      return this.rpc<{ matchId: string }>(rpcId, payload);
    }
  }

  async abandonMatchStartup(startupOperationId: string, matchId?: string): Promise<boolean> {
    const result = await this.rpc<{ abandoned: boolean }>('abandon_match_startup', {
      startupOperationId, ...(matchId ? { matchId } : {}),
    });
    return result.abandoned === true;
  }

  async cancelMatchmaking(): Promise<{ matchId?: string }> {
    ++this.matchmakingGeneration;
    this.restoreSearch();
    const searchId = this.logicalSearchId;
    const owner = this.logicalSearchOwner;
    const checkOwner = () => {
      if (owner && owner !== this.session?.user_id) throw new Error('Search session changed');
      if (this.logicalSearchId !== searchId) throw new Error('Search superseded');
    };
    let result: { cancelled?: boolean; matchId?: string; pending?: boolean } = {};
    if (searchId && owner === this.session?.user_id) {
      // A replacement may not have committed yet. Cancel both identities before
      // authorizing solo play, including after a lost acknowledgement or reload.
      const ids = Array.from(new Set([searchId, ...this.searchPredecessors]));
      for (const id of ids) {
        let cancellation: typeof result = {};
        let retried = false;
        for (let attempt = 0; attempt < 5; attempt++) {
          checkOwner();
          try {
            cancellation = await this.rpc<typeof result>('cancel_matchmaking', { searchId: id });
          } catch (error) {
            checkOwner();
            // HTTP can fail while the socket is still accepting matches.
            // Withdraw the ticket immediately, retaining its event callback
            // and logical search ID until the server resolves the race.
            const ticket = this.currentMatchmakerTicket;
            const socket = this.matchmakingOperation?.socket || this.socket;
            this.currentMatchmakerTicket = null;
            if (socket && ticket) await this.removeSearchTicket(socket, ticket);
            await this.retryAbandonedSearchTickets();
            checkOwner();
            if (retried || attempt === 4) throw error;
            retried = true;
            continue;
          }
          checkOwner();
          if (!cancellation.pending) break;
          await new Promise(resolve => setTimeout(resolve, 200 * (attempt + 1)));
        }
        if (cancellation.pending) throw new Error('A match is being prepared. Please try cancelling again.');
        if (!cancellation.matchId && cancellation.cancelled !== true) throw new Error('Cancellation could not be confirmed. Please try again.');
        if (!result.matchId) result = cancellation;
      }
    }
    if (this.logicalSearchId !== searchId) throw new Error('Search superseded');
    const ticket = this.currentMatchmakerTicket;
    const socket = this.matchmakingOperation?.socket || this.socket;
    this.matchmakingOperation = null;
    this.currentMatchmakerTicket = null;
    if (socket && ticket) await this.removeSearchTicket(socket, ticket);
    await this.retryAbandonedSearchTickets();
    if (this.logicalSearchId !== searchId || (owner && owner !== this.session?.user_id)) throw new Error('Search superseded');
    this.rememberSearch(null, owner);
    return result;
  }

  isInMatchmaking(): boolean {
    return this.matchmakingOperation !== null || this.abandonedMatchmakerTickets.size > 0;
  }

  private async removeSearchTicket(socket: Socket, ticket: string): Promise<void> {
    this.abandonedMatchmakerTickets.set(ticket, socket);
    const attempts = (this.ticketRemovalAttempts.get(ticket) || 0) + 1;
    this.ticketRemovalAttempts.set(ticket, attempts);
    try {
      await socket.removeMatchmaker(ticket);
      if (this.abandonedMatchmakerTickets.get(ticket) === socket) this.abandonedMatchmakerTickets.delete(ticket);
      this.ticketRemovalAttempts.delete(ticket);
    } catch (error) {
      const message = error instanceof Error ? error.message : String((error as { message?: string })?.message || error);
      // Nakama 3.21 reports an already consumed/removed ticket as BAD_INPUT.
      if (/matchmaker ticket not found/i.test(message) || socket !== this.socket) {
        this.abandonedMatchmakerTickets.delete(ticket);
        this.ticketRemovalAttempts.delete(ticket);
      } else if (attempts >= 3) {
        // Native tickets have no TTL. Closing their session is the only safe
        // bound after repeated network failures; never reuse a full ticket pool.
        this.disposeSocketSilently();
        this.setConnectionState('disconnected');
        throw new Error('Could not clear the old search. Reconnect and try again.');
      } else {
        console.warn('Matchmaker removal will retry', error);
      }
    }
  }

  private async retryAbandonedSearchTickets(): Promise<void> {
    for (const [ticket, socket] of this.abandonedMatchmakerTickets) {
      if (socket === this.socket) await this.removeSearchTicket(socket, ticket);
    }
  }

  getCurrentMatchId(): string | null {
    return this.matchMembershipValid && this.connectionState === 'connected' ? this.currentMatchId : null;
  }

  async joinMatch(matchId: string, token?: string, metadata?: Record<string, unknown>): Promise<void> {
    if (!this.socket) {
      throw new Error('Socket not connected');
    }

    const generation = ++this.matchJoinGeneration;
    const socket = this.socket;
    const joinMetadata = { ...metadata, questionSequenceVersion: '2' };
    this.joiningMatchId = matchId;
    try {
      if (!metadata?.spectator && metadata?.role !== 'spectator') {
        // Acknowledgement records actual delivery. An absent acknowledgement
        // can never be used to punish a player who never received the assignment.
        try { await this.matchControl('ack', matchId); } catch { /* Joining itself also acknowledges receipt. */ }
      }
      if (socket !== this.socket || generation !== this.matchJoinGeneration) throw new Error('Match join was cancelled');
      await socket.joinMatch(matchId, token, joinMetadata);
      if (socket !== this.socket || generation !== this.matchJoinGeneration) {
        // The server accepted a join whose client intent has since been cancelled.
        // A newer join to this same match owns the membership and must survive.
        if (this.currentMatchId !== matchId && this.joiningMatchId !== matchId) {
          try { await socket.leaveMatch(matchId); } catch (error) {
            console.warn('Could not leave an obsolete match join', error);
          }
        }
        throw new Error('Match join was cancelled');
      }
      this.currentMatchId = matchId;
      this.matchMembershipValid = true;
      this.currentMatchToken = token || null;
      this.currentMatchMetadata = joinMetadata;
    } finally {
      if (generation === this.matchJoinGeneration) this.joiningMatchId = null;
    }
  }

  async leaveMatch(): Promise<void> {
    ++this.matchJoinGeneration;
    this.joiningMatchId = null;
    this.matchMembershipValid = false;
    if (!this.socket || !this.currentMatchId) return;

    const matchId = this.currentMatchId;
    this.currentMatchId = null;
    this.currentMatchToken = null;
    this.currentMatchMetadata = null;
    await this.socket.leaveMatch(matchId);
  }

  async matchControl(action: 'ack' | 'status' | 'leave', matchId = this.currentMatchId): Promise<MatchConductData> {
    if (!matchId) throw new Error('No active match');
    return this.rpc<MatchConductData>('match_control', {matchId, action});
  }

  async surrender(matchId = this.currentMatchId): Promise<void> {
    await this.matchControl('leave', matchId);
  }

  async requestRematch(): Promise<void> {
    if (!this.socket || !this.currentMatchId) {
      throw new Error('Not in a match');
    }

    await this.socket.sendMatchState(
      this.currentMatchId,
      OpCode.REMATCH_REQUEST,
      new TextEncoder().encode('{}')
    );
  }

  async submitAnswer(answerIndex: number, questionNumber: number, questionId: string): Promise<void> {
    if (!this.socket || !this.currentMatchId) {
      throw new Error('Not in a match');
    }

    const data = JSON.stringify({ answerIndex, questionNumber, questionId });
    await this.socket.sendMatchState(
      this.currentMatchId,
      OpCode.SUBMIT_ANSWER,
      new TextEncoder().encode(data)
    );
  }

  async reportMediaReadiness(questionNumber: number, questionId: string, status: 'ready' | 'failed'): Promise<void> {
    if (!this.socket || !this.currentMatchId) throw new Error('Not in a match');
    await this.socket.sendMatchState(this.currentMatchId, OpCode.MEDIA_READINESS,
      new TextEncoder().encode(JSON.stringify({ questionNumber, questionId, status })));
  }

  async requestTimeSync(): Promise<void> {
    if (!this.socket || !this.currentMatchId) {
      throw new Error('Not in a match');
    }

    const data = JSON.stringify({ clientTimeMs: Date.now() });
    await this.socket.sendMatchState(
      this.currentMatchId,
      OpCode.TIME_SYNC_REQUEST,
      new TextEncoder().encode(data)
    );
  }

  async uploadCommunityImage(request: { requestId: string; dataUrl: string }): Promise<{ image: CommunityImage }> {
    return this.rpc('community_media', { operation: 'upload', ...request });
  }

  async readCommunityImage(imageId: string): Promise<{ dataUrl: string }> {
    return this.rpc('community_media', { operation: 'read', imageId });
  }

  async rpc<T>(rpcId: string, payload?: object, timeoutMs: number = 30000): Promise<T> {
    if (!this.session) {
      throw new Error('Not authenticated');
    }
    if (this.session.isexpired(Date.now() / 1000)) {
      const refreshed = await this.tryRefreshSession();
      if (!refreshed || !this.session) {
        throw new Error('Session expired. Please login again.');
      }
    }

    // Create a timeout promise
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error(`RPC ${rpcId} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    try {
      // Race between RPC call and timeout
      const response = await Promise.race([
        this.client.rpc(this.session, rpcId, payload || {}),
        timeoutPromise,
      ]);

      if (typeof response.payload === 'string') {
        if (!response.payload) {
          throw new Error(`RPC ${rpcId} returned empty response`);
        }
        return safeParseJson<T>(response.payload, `rpc:${rpcId}`);
      }
      if (response.payload && typeof response.payload === 'object') {
        return response.payload as T;
      }
      throw new Error(`RPC ${rpcId} returned unexpected response`);
    } catch (error) {
      throw await this.toRpcError(error, rpcId);
    }
  }

  // ============================================================================
  // WEB AUTHENTICATION METHODS
  // ============================================================================

  // Validate a referral code before registration
  async validateReferralCode(code: string): Promise<{ valid: boolean; error?: string }> {
    let response;
    try {
      response = await this.client.rpc(
        await this.getOrCreateAnonSession(),
        'validate_referral_code',
        { code }
      );
    } catch (error) {
      throw await this.toRpcError(error, 'validate_referral_code');
    }

    if (typeof response.payload === 'string') {
      return safeParseJson(response.payload, 'rpc:validate_referral_code');
    }
    return response.payload as { valid: boolean; error?: string };
  }

  // Register a new web user with nickname, password, and referral code
  async registerWeb(nickname: string, password: string, referralCode: string): Promise<WebAuthResponse> {
    const generation = ++this.authGeneration;
    let response;
    try {
      response = await this.client.rpc(
        await this.getOrCreateAnonSession(),
        'web_register',
        { nickname, password, referralCode }
      );
    } catch (error) {
      throw await this.toRpcError(error, 'web_register');
    }

    let result: WebAuthResponse;
    if (typeof response.payload === 'string') {
      result = safeParseJson<WebAuthResponse>(response.payload, 'rpc:web_register');
    } else {
      result = response.payload as WebAuthResponse;
    }

    if (!result.success) {
      throw new Error(result.error || 'Registration failed');
    }

    if (!result.authToken || !result.sessionToken) {
      throw new Error('Registration failed');
    }

    // Authenticate with Nakama using the web session token
    await this.adoptSession(this.client.authenticateCustom(
      result.authToken,
      false,
      undefined,
      { webSessionToken: result.sessionToken }
    ), generation);

    // Save session for persistence
    this.saveWebSession(result.authToken, nickname);

    return result;
  }

  // Login an existing web user
  async loginWeb(nickname: string, password: string): Promise<WebAuthResponse> {
    const generation = ++this.authGeneration;
    let response;
    try {
      response = await this.client.rpc(
        await this.getOrCreateAnonSession(),
        'web_login',
        { nickname, password }
      );
    } catch (error) {
      throw await this.toRpcError(error, 'web_login');
    }

    let result: WebAuthResponse;
    if (typeof response.payload === 'string') {
      result = safeParseJson<WebAuthResponse>(response.payload, 'rpc:web_login');
    } else {
      result = response.payload as WebAuthResponse;
    }

    if (!result.success) {
      throw new Error(result.error || 'Login failed');
    }

    if (!result.authToken || !result.sessionToken) {
      throw new Error('Login failed');
    }

    // Authenticate with Nakama using the web session token
    await this.adoptSession(this.client.authenticateCustom(
      result.authToken,
      false,
      undefined,
      { webSessionToken: result.sessionToken }
    ), generation);

    // Save session for persistence
    this.saveWebSession(result.authToken, nickname);

    return result;
  }

  // The host server signs the handoff; a user ID alone is not a credential.
  async loginBridge(payload: BridgeAuthPayload): Promise<WebAuthResponse> {
    const generation = ++this.authGeneration;
    const bridgeUserId = payload.bridgeUserId?.trim();
    if (!bridgeUserId) {
      throw new Error('Bridge user id is required');
    }
    if (!payload.bridgeToken) throw new Error('Signed bridge credential is required');
    const bridgeDisplayName = (payload.bridgeDisplayName || payload.displayName || '').trim();

    const customId = bridgeUserId.startsWith('quizzy_')
      ? bridgeUserId
      : `quizzy_${bridgeUserId}`;

    const authVars: Record<string, string> = { source: 'quizzy_bridge', bridgeToken: payload.bridgeToken };
    if (bridgeDisplayName) {
      authVars.bridgeDisplayName = bridgeDisplayName;
      authVars.displayName = bridgeDisplayName;
    }

    const session = await this.adoptSession(this.client.authenticateCustom(
      customId,
      true,
      undefined,
      authVars
    ), generation);

    const profile = await this.rpc<ProfileResponse>('get_profile');
    if (generation !== this.authGeneration || this.session !== session) throw new Error('Authentication superseded');
    const resolvedDisplayName = (
      profile.displayName ||
      bridgeDisplayName ||
      profile.username ||
      this.session.username ||
      customId
    ).trim();
    const nickname = resolvedDisplayName || customId;

    // Persist as web session so refresh/reopen works without re-bridge.
    this.saveWebSession(customId, nickname);

    return {
      success: true,
      userId: profile.userId || this.session.user_id || '',
      username: profile.username || this.session.username || nickname,
      displayName: nickname,
      authToken: customId,
      sessionToken: this.session.token,
      globalMmr: {
        mmr: profile.globalMmr.mmr,
        gamesPlayed: profile.globalMmr.gamesPlayed,
        wins: profile.globalMmr.wins,
        losses: profile.globalMmr.losses || 0,
        draws: profile.globalMmr.draws || 0,
        rankTier: profile.globalMmr.rankTier,
        peakMmr: profile.globalMmr.peakMmr ?? profile.globalMmr.mmr,
      },
    };
  }

  // Get user's own referral code
  async getMyReferralCode(): Promise<ReferralCodeInfo> {
    if (!this.session) {
      throw new Error('Not authenticated');
    }
    return await this.rpc<ReferralCodeInfo>('get_my_referral_code');
  }

  // Create or get an anonymous session for unauthenticated RPCs
  private anonSession: Session | null = null;
  private getPublicDeviceId(): string {
    try {
      const stored = localStorage.getItem('public_device_id');
      if (stored) {
        return stored;
      }
      const randomPart = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const deviceId = `web_public_${randomPart}`;
      localStorage.setItem('public_device_id', deviceId);
      return deviceId;
    } catch {
      return `web_public_fallback_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    }
  }

  private async getOrCreateAnonSession(): Promise<Session> {
    if (this.anonSession && !this.anonSession.isexpired(Date.now() / 1000)) {
      return this.anonSession;
    }
    // Use a persistent per-browser device ID to avoid global shared anonymous sessions.
    const deviceId = this.getPublicDeviceId();
    this.anonSession = await this.client.authenticateDevice(deviceId, true);
    return this.anonSession;
  }

  private async tryRefreshSession(): Promise<boolean> {
    if (this.refreshAttempt) return this.refreshAttempt;
    const attempt = this.refreshSession();
    this.refreshAttempt = attempt;
    try {
      return await attempt;
    } finally {
      if (this.refreshAttempt === attempt) this.refreshAttempt = null;
    }
  }

  private async refreshSession(): Promise<boolean> {
    if (!this.session) return false;
    try {
      const previous = this.session;
      const refreshed = await this.client.sessionRefresh(previous);
      if (this.session !== previous) return false;
      this.session = refreshed;
      try {
        const authToken = localStorage.getItem('web_auth_token');
        if (authToken) {
          this.saveWebSession(authToken, localStorage.getItem('web_nickname') || '');
        } else {
          this.saveTelegramWebSession(this.getStoredTelegramId() || 0);
        }
      } catch {
        // Session refresh succeeded; storage sync best-effort only.
      }
      return true;
    } catch {
      return false;
    }
  }

  // Save web session to localStorage for persistence
  private saveWebSession(authToken: string, nickname: string): void {
    try {
      localStorage.setItem('web_auth_token', authToken);
      localStorage.setItem('web_nickname', nickname);
      if (this.session) {
        localStorage.setItem('web_session_token', this.session.token);
        localStorage.setItem('web_session_refresh', this.session.refresh_token);
      }
    } catch (error) {
      console.warn('Failed to save web session:', error);
    }
  }

  private saveTelegramWebSession(telegramId: number): void {
    try {
      if (this.session) {
        localStorage.setItem('telegram_session_token', this.session.token);
        localStorage.setItem('telegram_session_refresh', this.session.refresh_token);
      }
      localStorage.setItem('telegram_login_id', telegramId.toString());
    } catch (error) {
      console.warn('Failed to save Telegram session:', error);
    }
  }

  // Invalid credentials and a temporary outage need different recovery paths.
  // Only an explicit rejection or invalid/expired stored token removes credentials.
  private async restoreSavedSession(provider: 'web' | 'telegram'): Promise<boolean> {
    const generation = ++this.authGeneration;
    const isWeb = provider === 'web';
    const clear = () => isWeb ? this.clearWebSession() : this.clearTelegramWebSession();
    const authToken = isWeb ? localStorage.getItem('web_auth_token') : null;
    const sessionToken = localStorage.getItem(`${provider}_session_token`);
    const refreshToken = localStorage.getItem(`${provider}_session_refresh`);
    if (!sessionToken || (isWeb && !authToken)) {
      clear();
      return false;
    }

    let session: Session;
    try {
      session = Session.restore(sessionToken, refreshToken || '');
    } catch {
      clear();
      return false;
    }
    if (session.isexpired(Date.now() / 1000)) {
      if (!refreshToken || session.isrefreshexpired(Date.now() / 1000)) {
        clear();
        return false;
      }
      try {
        session = await this.client.sessionRefresh(session);
        if (generation !== this.authGeneration) return false;
      } catch (error) {
        if (generation !== this.authGeneration) return false;
        if (isAuthenticationRejected(error) || (error instanceof Response && error.status === 400)) {
          clear();
          return false;
        }
        throw error;
      }
      this.session = session;
      if (isWeb) this.saveWebSession(authToken!, localStorage.getItem('web_nickname') || '');
      else this.saveTelegramWebSession(this.getStoredTelegramId() || 0);
    }
    if (generation !== this.authGeneration) return false;
    this.session = session;
    return true;
  }

  async restoreWebSession(): Promise<boolean> {
    return this.restoreSavedSession('web');
  }

  async restoreTelegramWebSession(): Promise<boolean> {
    return this.restoreSavedSession('telegram');
  }

  // Clear web session from localStorage
  clearWebSession(): void {
    try {
      localStorage.removeItem('web_auth_token');
      localStorage.removeItem('web_nickname');
      localStorage.removeItem('web_session_token');
      localStorage.removeItem('web_session_refresh');
    } catch (error) {
      console.warn('Failed to clear web session:', error);
    }
  }

  clearTelegramWebSession(): void {
    try {
      localStorage.removeItem('telegram_session_token');
      localStorage.removeItem('telegram_session_refresh');
      localStorage.removeItem('telegram_login_id');
    } catch (error) {
      console.warn('Failed to clear Telegram session:', error);
    }
  }

  // Revoke web session on server
  async logoutWeb(): Promise<void> {
    if (!this.session) {
      return;
    }
    try {
      await this.rpc('web_logout');
    } catch (error) {
      console.warn('Failed to revoke web session:', error);
    }
  }

  // Check if there's a stored web session
  hasStoredWebSession(): boolean {
    try {
      return !!localStorage.getItem('web_auth_token');
    } catch {
      return false;
    }
  }

  hasStoredTelegramSession(): boolean {
    try {
      return !!localStorage.getItem('telegram_session_token');
    } catch {
      return false;
    }
  }

  getStoredTelegramId(): number | null {
    try {
      const raw = localStorage.getItem('telegram_login_id');
      if (!raw) return null;
      const parsed = parseInt(raw, 10);
      return Number.isFinite(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  // Get stored web nickname
  getStoredWebNickname(): string | null {
    try {
      return localStorage.getItem('web_nickname');
    } catch {
      return null;
    }
  }

  disconnect(): void {
    if (this.logicalSearchId && this.session) {
      void this.rpc('cancel_matchmaking', { searchId: this.logicalSearchId }).catch(() => undefined);
    }
    // Keep the tab's receipt until cancellation is confirmed; a reload or a
    // failed logout cleanup must still be able to cancel this exact search.
    ++this.authGeneration;
    ++this.matchmakingGeneration;
    ++this.matchJoinGeneration;
    this.refreshAttempt = null;
    this.reconnecting = false;
    this.connectionAttempt = null;
    this.disposeSocketSilently();
    this.session = null;
    this.joiningMatchId = null;
    this.currentMatchId = null;
    this.currentMatchToken = null;
    this.currentMatchMetadata = null;
    this.currentMatchmakerTicket = null;
    this.matchmakingOperation = null;
    this.abandonedMatchmakerTickets.clear();
    this.ticketRemovalAttempts.clear();
    this.logicalSearchId = null;
    this.logicalSearchOwner = null;
    this.searchPredecessors = [];
    this.eventCallbacks = {};
    this.socialCallbacks = {};
    this.followedUserIds.clear();
    this.setConnectionState('disconnected');
  }

  // Check if connection is healthy
  isConnected(): boolean {
    return this.connectionState === 'connected' && this.socket !== null;
  }
}

export const nakama = NakamaClient.getInstance();
export default nakama;
