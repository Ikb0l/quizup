// Local fixture: real inbox, actions and confirmation; preference writes stay in memory.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/lib/i18n';
import { changeLanguage as prepareFixtureLanguage } from '../src/lib/i18n';
import '../src/index.css';
import '../src/styles/discovery-fonts.css';
import '../src/styles/discovery.css';
import '../src/styles/arena-theme.css';
import '../src/styles/match.css';
import '../src/styles/social.css';
import '../src/styles/discovery-presentation.css';
import '../src/styles/chat.css';
import '../src/styles/reference-fonts.css';
import '../src/styles/product-system.css';
import '../src/styles/product-clarity.css';
import MessagesScreen from '../src/components/chat/MessagesScreen';
import { useChatStore, type Conversation } from '../src/stores/chatStore';
import { useFriendsStore } from '../src/stores/friendsStore';

await prepareFixtureLanguage(new URLSearchParams(location.search).get('lang') || 'en');
const conversation: Conversation = { id: 'conversation', peerId: 'friend', peer: { userId: 'friend', username: 'friend', displayName: 'Learning friend' },
  permission: 'allowed', lastSequence: 1, readSequence: 0, unreadCount: 1, lastMessage: null, updatedAt: '2026-09-08T12:00:00Z' };
useFriendsStore.setState({ friends: [], fetchFriends: async () => {} });
useChatStore.setState({ ownerId: 'owner', conversations: [conversation], inboxLoaded: true, inboxLoading: false,
  refreshInbox: async () => {}, setInboxQuery: async () => {}, setInboxView: async inboxView => { useChatStore.setState({ inboxView }); },
  setPreference: async (current, action, value) => {
    if (action === 'archive') useChatStore.setState({ conversations: [{ ...current, archived: !!value }], archivedCount: value ? 1 : 0 });
    return true;
  },
});
createRoot(document.getElementById('root')!).render(<StrictMode><MessagesScreen peerId={null} onBack={() => {}} onOpenPlayer={() => {}} onFindFriends={() => {}} /></StrictMode>);
