import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createStore } from 'zustand';
import { createSessionClocks } from '../../lib/gameplay/matchClockStore';
import { SessionContext, type MatchSessionState } from '../../hooks/useMatchSession';
export type { MatchSessionState, MatchSessionStore } from '../../hooks/useMatchSession';

export function MatchSessionProvider({ value, children }: { value: MatchSessionState; children: ReactNode }) {
  const [session] = useState(() => {
    const store = createStore<MatchSessionState>(() => value);
    return { store, clocks: createSessionClocks(store) };
  });
  useLayoutEffect(() => { session.store.setState(value, true); }, [session, value]);
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}
