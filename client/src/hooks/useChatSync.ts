import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../shared/lib/nakama';
import { isChatMuted, useChatStore } from '../stores/chatStore';
import { useAuthStore } from '../stores/authStore';
import { useNotificationStore } from '../stores/notificationStore';

export function useChatSync(ownerId: string | null) {
  const { t } = useTranslation();
  const translate = useRef(t);
  useEffect(() => { translate.current = t; }, [t]);
  useEffect(() => {
    useChatStore.getState().setOwner(ownerId);
    if (!ownerId) return;
    let active = true, timer: ReturnType<typeof setTimeout> | null = null;
    const seen = new Set<string>();
    const refresh = () => {
      if (!active || document.hidden) return;
      void useChatStore.getState().refreshInbox();
      void useChatStore.getState().sync();
    };
    const schedule = () => {
      if (!timer) timer = setTimeout(() => { timer = null; refresh(); }, 100);
    };
    nakama.setSocialEventCallbacks({ onChatChanged: event => {
      if (!active) return;
      schedule();
      if (event.alert && event.messageId && !seen.has(event.messageId)
        && (useChatStore.getState().peerId !== event.peerId || document.hidden)) {
        const version = useChatStore.getState().memberStates[event.peerId]?.stateVersion ?? 0;
        // Signals can be delayed. Check current mute/read/visibility before displaying an alert.
        void nakama.rpc<{ allowed: boolean }>('direct_chat_alert', { peerId: event.peerId, messageId: event.messageId }).then(result => {
          const state = useChatStore.getState(), member = state.memberStates[event.peerId];
          if (!active || state.ownerId !== ownerId || !result.allowed || (state.peerId === event.peerId && !document.hidden)
            || ((member?.stateVersion ?? 0) > version && isChatMuted(member, Date.now() + state.clockOffset))) return;
          useNotificationStore.getState().addToast({ type: 'direct_message', title: translate.current('chat.newMessage'), icon: '✉', duration: 5000, data: { peerId: event.peerId } });
        }).catch(() => { /* History and badges still recover through the independent sync path. */ });
      }
      if (event.messageId) seen.add(event.messageId);
      if (seen.size > 200) seen.delete(seen.values().next().value!);
    } });
    const unsubscribe = nakama.onConnectionStateChange(state => { if (state === 'connected') schedule(); });
    const interval = setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return () => {
      active = false; if (timer) clearTimeout(timer); clearInterval(interval); unsubscribe();
      window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh);
      const auth = useAuthStore.getState();
      useChatStore.getState().setOwner(null, auth.isAuthenticated && auth.user?.userId === ownerId);
    };
  }, [ownerId]);
}
