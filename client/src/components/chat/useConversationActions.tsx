import { useChatClock } from './useChatClock';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useChatStore, isChatMuted, type Conversation } from '../../stores/chatStore';
import { backToMessages } from '../../lib/chat-navigation';
import { ArchiveIcon, CheckIcon, MuteIcon, PinIcon, TrashIcon, UnreadIcon } from '../ui/Icons';
import type { ChatMenuAction } from './ChatMenu';

export function useConversationActions(conversation: Conversation | null, fromThread = false): ChatMenuAction[] {
  const { t } = useTranslation();
  const state = useChatStore(useShallow(state => ({
    preference: state.preference, management: state.management, clockOffset: state.clockOffset,
    member: conversation ? state.memberStates[conversation.peerId] : undefined,
    setPreference: state.setPreference, setMuteTarget: state.setMuteTarget, prepareManagement: state.prepareManagement,
  })));
  const now = useChatClock();
  if (!conversation?.id) return [];
  const busy = !!state.preference?.saving || !!state.management?.saving;
  const current = { ...conversation, ...state.member };
  const hasUnread = current.unreadCount > 0 || current.unreadReminder;
  return [
    ...(!current.archived ? [{ label: t(current.pinnedAt ? 'chat.unpin' : 'chat.pin'), icon: <PinIcon size={19} />, disabled: busy,
      run: () => { void state.setPreference(current, 'pin', !current.pinnedAt); } }] : []),
    { label: t(current.archived ? 'chat.unarchive' : 'chat.archive'), icon: <ArchiveIcon size={19} />, disabled: busy,
      run: () => { void state.setPreference(current, 'archive', !current.archived); } },
    { label: t(isChatMuted(current, now + state.clockOffset) ? 'chat.muteSettings' : 'chat.mute'), icon: <MuteIcon size={19} />, disabled: busy,
      run: () => state.setMuteTarget(current) },
    { label: t(hasUnread ? 'chat.markRead' : 'chat.markUnread'), icon: hasUnread ? <CheckIcon size={19} /> : <UnreadIcon size={19} />, disabled: busy,
      run: () => { void state.setPreference(current, hasUnread ? 'read' : 'reminder', hasUnread ? null : true).then(success => {
        if (success && !hasUnread && fromThread && useChatStore.getState().peerId === current.peerId) backToMessages();
      }); } },
    { label: t('chat.clearHistory'), icon: <TrashIcon size={19} />, destructive: true, disabled: busy,
      run: () => state.prepareManagement(current, 'clear') },
    { label: t('chat.deleteChat'), icon: <TrashIcon size={19} />, destructive: true, disabled: busy,
      run: () => state.prepareManagement(current, 'delete') },
  ];
}
