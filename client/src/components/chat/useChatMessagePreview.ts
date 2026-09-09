import { useTranslation } from 'react-i18next';
import type { ChatReply } from '../../stores/chatStore';

export function useChatMessagePreview() {
  const { t, i18n } = useTranslation();
  return (message: Pick<ChatReply, 'body' | 'kind' | 'sticker' | 'deletedAt' | 'unavailable'>) => {
    if (message.unavailable) return t('chat.originalUnavailable');
    if (message.deletedAt) return t('chat.deleted');
    return message.kind === 'sticker' ? t('chat.stickerDescription', { description: message.sticker?.description[i18n.language.startsWith('uz') ? 'uz' : 'en'] || t('chat.sticker') }) : message.body || '';
  };
}
