import { useGameStore } from '../../stores/gameStore';

/**
 * Server-relative wall clock for animation frames and scheduled boundaries.
 * Reads the freshest offset from the store without subscribing React to it.
 */
export function getServerNow(): number {
  const offset = useGameStore.getState().serverTimeOffsetMs;
  return Date.now() - (Number.isFinite(offset) ? (offset as number) : 0);
}
