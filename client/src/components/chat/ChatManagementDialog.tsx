import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useChatStore } from '../../stores/chatStore';
import { backToMessages } from '../../lib/chat-navigation';
import { SocialDialog } from '../social/SocialUI';
import { useChatMessagePreview } from './useChatMessagePreview';

export function ChatManagementDialog() {
  const { t } = useTranslation();
  const state = useChatStore(useShallow(state => ({ management: state.management, peerId: state.peerId, messages: state.messages, drafts: state.drafts, outbox: state.outbox, sync: state.sync, refreshInbox: state.refreshInbox, cancelManagement: state.cancelManagement, confirmManagement: state.confirmManagement }))), action = state.management;
  const preview = useChatMessagePreview();
  if (!action) return null;
  const prefix = action.action === 'hide_message' ? 'removeMessage' : action.action === 'clear' ? 'clearHistory' : action.action === 'restore' ? 'restoreChat' : 'deleteChat';
  const message = state.peerId === action.peerId ? state.messages.find(message => message.id === action.messageId) : null;
  const unsent = action.action === 'delete' && (!!state.drafts[action.peerId] || state.outbox.some(message => message.peerId === action.peerId));
  const review = async () => {
    await state.sync(); await state.refreshInbox();
    const current = useChatStore.getState();
    const conversation = current.peerId === action.peerId ? current.conversation : current.conversations.find(conversation => conversation.peerId === action.peerId);
    if (conversation) current.prepareManagement(conversation, action.action, action.messageId);
    else current.cancelManagement();
  };
  return <SocialDialog title={t('chat.' + prefix + 'Title', { name: action.name })} onClose={state.cancelManagement} busy={action.saving}
    footer={<div className="chat-confirm-actions">
      <button className="duel-button duel-button--secondary" disabled={action.saving} onClick={state.cancelManagement}>{t('common.cancel')}</button>
      {action.error === 'chatChanged' ? <button className="duel-button" onClick={() => void review()}>{t('chat.reviewAction')}</button>
        : <button className={'duel-button' + (action.action !== 'restore' ? ' duel-button--danger' : '')} disabled={action.saving || action.error === 'messageUnavailable'} onClick={async () => {
          const succeeded = await state.confirmManagement(), current = useChatStore.getState();
          if (succeeded && action.action === 'delete' && current.peerId === action.peerId && current.memberStates[action.peerId]?.inboxHidden) backToMessages();
        }}>{t(action.saving ? 'common.loading' : 'chat.' + prefix)}</button>}
    </div>}>
    <p>{t('chat.' + prefix + 'Hint')}</p>
    {message && <blockquote className="chat-delete-preview">{preview(message)}</blockquote>}
    {unsent && <p className="chat-action-error">{t('chat.deleteUnsentHint')}</p>}
    {action.error && <p data-feedback="notice" role="alert" className="chat-action-error">{t('chat.errors.' + action.error)}</p>}
  </SocialDialog>;
}
