import { useEffect, useState } from 'react';
import nakama from '../shared/lib/nakama';
import { useAuthStore } from '../stores/authStore';

export interface RankedConductStatus {
  serverTimeMs: number;
  cooldownUntil: number;
  reason: 'surrender' | 'disconnect' | 'no_show' | 'afk' | null;
  incidents: number;
  nextCooldownSeconds: number;
}
export function useRankedConduct(enabled = true) {
  const userId = useAuthStore(state => state.user?.userId);
  const [snapshot, setSnapshot] = useState<{ owner: string; status: RankedConductStatus; receivedAt: number } | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const owner = nakama.getSession()?.user_id;
    if (!enabled || !owner) return;
    let disposed = false;
    const refresh = () => {
      void nakama.rpc<RankedConductStatus>('get_ranked_conduct', {}).then(status => {
        if (!disposed && nakama.getSession()?.user_id === owner) {
          const receivedAt = Date.now();
          setSnapshot({owner,status,receivedAt}); setNow(receivedAt);
        }
      }).catch(() => { /* Admission remains enforced by the server. */ });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { disposed = true; window.removeEventListener('focus', refresh); };
  }, [enabled, userId]);
  const current = snapshot?.owner === nakama.getSession()?.user_id ? snapshot : null;
  const expiresAt = current ? current.receivedAt + current.status.cooldownUntil - current.status.serverTimeMs : 0;
  useEffect(() => {
    if (!enabled || expiresAt <= Date.now()) return;
    const timer = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= expiresAt) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [enabled, expiresAt]);
  return {status:current?.status || null, remainingMs:Math.max(0, expiresAt-now)};
}
export function formatConductTime(milliseconds: number): string {
  const seconds = Math.max(0, Math.ceil(milliseconds/1000));
  const minutes = Math.floor(seconds/60);
  return `${minutes}:${String(seconds%60).padStart(2,'0')}`;
}
