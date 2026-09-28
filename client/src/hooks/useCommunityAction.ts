import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../stores/authStore';
import { communityError, useCommunityStore } from '../stores/communityStore';
import { createCommunityWriteRetry } from '../lib/community-write-retry';
import type { CommunityWriteRequest } from '../shared/types/community';

type Intent = Omit<CommunityWriteRequest, 'requestId'>;
export function useCommunityAction() {
  const [retry] = useState(createCommunityWriteRetry);
  const [error, setError] = useState<string | null>(null);
  const [failedIntent, setFailedIntent] = useState<Intent | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(true), saving = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  async function act(intent: Intent) {
    const owner = useAuthStore.getState().user?.userId;
    if (!owner || saving.current) return false;
    saving.current = true; setBusy(true); setError(null);
    const request = retry.prepare(owner, intent);
    try {
      await useCommunityStore.getState().write(request);
      retry.complete(owner, request);
      if (!active.current || useAuthStore.getState().user?.userId !== owner) return false;
      setFailedIntent(null);
      return true;
    } catch (reason) {
      if (active.current && useAuthStore.getState().user?.userId === owner) { setFailedIntent(intent); setError(communityError(reason)); }
      return false;
    } finally { saving.current = false; if (active.current) setBusy(false); }
  }
  return { act, busy, error, failedIntent, clearError: () => { setError(null); setFailedIntent(null); } };
}
