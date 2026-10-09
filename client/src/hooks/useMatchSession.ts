import type { SeasonMatchPublic } from '../shared/types/seasons';
import { createContext, useContext, type ReactNode } from 'react';
import { useStore, type StoreApi } from 'zustand';
import { useGameStore } from '../stores/gameStore';
import { createSessionClocks } from '../lib/gameplay/matchClockStore';
/** Only presentation data and explicitly supplied input callbacks cross this boundary.
 * A saved attempt cannot acquire or mutate the live match store through this API. */
export type MatchSessionState = Pick<ReturnType<typeof useGameStore.getState>,
  'phase' | 'matchId' | 'players' | 'isSpectator' | 'matchCategory' | 'roundIntro' |
  'queueParentCategory' | 'queueSubcategories' | 'matchMode' | 'queueMode' |
  'matchRatingPolicy' | 'matchPacing' | 'currentQuestion' | 'lastReveal' |
  'questionHistory' | 'mediaPreflight' | 'selectedAnswer' | 'answerSubmitted' |
  'connectionState' | 'error' | 'timeLimitMs' | 'questionStartServerMs' |
  'serverTimeOffsetMs' | 'countdown' | 'countdownStartedAtMs' | 'countdownEndsAtMs' |
  'pendingQuestion' | 'matchConduct' | 'submitAnswer' | 'openLeavePrompt' | 'consumePendingQuestion'> & {
    matchSeason?: SeasonMatchPublic | null;
    notice?: ReactNode;
    savedChallenge?: { userId: string; topicName: string; opponentStatus: 'not_started' | 'in_progress' | 'completed' | 'abandoned' };
  };
export type MatchSessionStore = Pick<StoreApi<MatchSessionState>, 'getState' | 'getInitialState' | 'subscribe'>;
export const SessionContext = createContext<{
  store: MatchSessionStore;
  clocks: ReturnType<typeof createSessionClocks>;
} | null>(null);

export function useMatchSessionStore(): MatchSessionStore {
  return useContext(SessionContext)?.store || useGameStore;
}
export function useSessionClocks() { return useContext(SessionContext)?.clocks; }
export function useMatchState<T = MatchSessionState>(selector: (state: MatchSessionState) => T = state => state as T): T {
  return useStore(useMatchSessionStore(), selector);
}
