import { useTranslation } from 'react-i18next';
import { useChatStore } from '../../stores/chatStore';
import { openMessages } from '../../lib/chat-navigation';
import { MessageIcon } from '../ui/Icons';

export function MessagesButton() {
  const { t } = useTranslation();
  const unread = useChatStore(state => state.unreadCount);
  return <button className="discovery-icon-button" onClick={() => openMessages()}
    aria-label={unread ? t('chat.unreadMessages', { count: unread }) : t('chat.messages')}>
    <MessageIcon size={22} />
    {unread > 0 && <span className="discovery-unread" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
  </button>;
}
