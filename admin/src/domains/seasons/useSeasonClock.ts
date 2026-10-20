import { useEffect, useState } from 'react';

/** Expired reviews and worker heartbeats update while the page stays open. */
export function useSeasonClock(offsetMs = 0) {
  const [now,setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()),15_000); return () => window.clearInterval(timer); },[]);
  return now + offsetMs;
}
