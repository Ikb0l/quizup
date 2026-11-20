import { useShallow } from 'zustand/react/shallow';
import { useChatClock } from './useChatClock';
import { useTranslation } from 'react-i18next';
import { useChatStore, isChatMuted } from '../../stores/chatStore';
import { SocialDialog } from '../social/SocialUI';

export function ChatMuteDialog() {
  const { t, i18n } = useTranslation();
  const state = useChatStore(useShallow(state => ({ muteTarget: state.muteTarget, memberStates: state.memberStates, preference: state.preference, clockOffset: state.clockOffset, setMuteTarget: state.setMuteTarget, setPreference: state.setPreference }))), target = state.muteTarget;
  const now = useChatClock();
  if (!target) return null;
  const current = { ...target, ...state.memberStates[target.peerId] };
  const busy = !!state.preference?.saving;
  const muted = isChatMuted(current, now + state.clockOffset);
  const until = current.mutedUntil && current.mutedUntil !== 'forever'
    ? new Date(current.mutedUntil).toLocaleString(i18n.language.startsWith('uz') ? 'uz' : 'en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;
  const close = () => { if (!busy) state.setMuteTarget(null); };
  return <SocialDialog title={t('chat.muteTitle', { name: target.peer.displayName })} onClose={close} busy={busy}>
    <p>{t('chat.muteHint')}</p>
    {muted && <p className="chat-mute__current">{t(until ? 'chat.mutedUntil' : 'chat.mutedForever', { date: until })}</p>}
    <div className="chat-mute__options">
      {(muted ? ['off', '60', '480', 'forever'] : ['60', '480', 'forever']).map(value => <button className="duel-button duel-button--secondary" key={value} disabled={busy}
        onClick={async () => { if (await state.setPreference(current, 'mute', value)) state.setMuteTarget(null); }}>{t('chat.muteDuration.' + value)}</button>)}
    </div>
    {state.preference?.error && <p className="chat-action-error" data-feedback="notice" role="alert">{t('chat.errors.' + state.preference.error)}</p>}
  </SocialDialog>;
}
