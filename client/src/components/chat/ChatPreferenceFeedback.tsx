import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useChatStore } from '../../stores/chatStore';
import { XIcon } from '../ui/Icons';

export function ChatPreferenceFeedback({ thread = false }: { thread?: boolean }) {
  const { t } = useTranslation();
  const { preference, retryPreference, dismissPreference } = useChatStore(useShallow(state => ({ preference: state.preference, retryPreference: state.retryPreference, dismissPreference: state.dismissPreference })));
  if (!preference || !preference.error) return null;
  return <div className={'chat-banner chat-preference-feedback' + (thread ? ' chat-preference-feedback--thread' : '')} data-feedback="notice" role="alert">
    <span>{t('chat.errors.' + preference.error)}</span>
    {preference.error === 'connection' && <button className="duel-text-button" disabled={preference.saving} onClick={() => void retryPreference()}>{t(preference.saving ? 'common.loading' : 'common.retry')}</button>}
    <button className="chat-icon-button" disabled={preference.saving} onClick={dismissPreference} aria-label={t('common.close')}><XIcon size={17} /></button>
  </div>;
}
