import { ConversationRow } from './ConversationRow';
import { useChatClock } from './useChatClock';
import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useChatStore, isChatMuted, type Conversation } from '../../stores/chatStore';
import { useFriendsStore } from '../../stores/friendsStore';
import { openMessages } from '../../lib/chat-navigation';
import { PlayerPortrait } from '../social/SocialUI';
import { ArrowLeftIcon, EditIcon, MessageIcon, RefreshIcon, SearchIcon, MuteIcon, PinIcon, XIcon } from '../ui/Icons';
import { ConversationScreen } from './ConversationScreen';
import { NewConversationDialog } from './NewConversationDialog';
import { ChatManagementDialog } from './ChatManagementDialog';
import { ChatMenu } from './ChatMenu';
import { ChatMuteDialog } from './ChatMuteDialog';
import { ChatPreferenceFeedback } from './ChatPreferenceFeedback';
import { useConversationActions } from './useConversationActions';
import { useChatMessagePreview } from './useChatMessagePreview';

interface MessagesScreenProps {
  peerId: string | null; onBack: () => void; onOpenPlayer: (id: string) => void; onFindFriends: () => void;
}

export default function MessagesScreen(props: MessagesScreenProps) {
  const ownerId = useChatStore(state => state.ownerId);
  return <MessagesView key={ownerId} {...props} />;
}

function MessagesView({ peerId, onBack, onOpenPlayer, onFindFriends }: MessagesScreenProps) {
  const { t, i18n } = useTranslation();
  // Drafts, history paging and reactions belong to the open conversation.
  // They must not redraw every inbox row on each composer keystroke.
  const state = useChatStore(useShallow(state => ({
    ownerId: state.ownerId, inboxQuery: state.inboxQuery, inboxView: state.inboxView,
    conversations: state.conversations, outbox: state.outbox, memberStates: state.memberStates,
    archivedCount: state.archivedCount, archivedAttention: state.archivedAttention,
    inboxLoading: state.inboxLoading, inboxLoadingMore: state.inboxLoadingMore,
    inboxLoaded: state.inboxLoaded, inboxError: state.inboxError, nextCursor: state.nextCursor,
    clockOffset: state.clockOffset, preference: state.preference, management: state.management,
    setInboxView: state.setInboxView, refreshInbox: state.refreshInbox,
    setPreference: state.setPreference, prepareManagement: state.prepareManagement,
  })));
  const preview = useChatMessagePreview();
  const now = useChatClock();
  const friends = useFriendsStore(s => s.friends);
  const [query, setQuery] = useState(state.inboxQuery), [newMessage, setNewMessage] = useState(false);
  const [menu, setMenu] = useState<{ conversation: Conversation; anchor: DOMRect } | null>(null);
  const [swipedPeer, setSwipedPeer] = useState<string | null>(null);
  const menuActions = useConversationActions(menu?.conversation || null);
  useEffect(() => { void useChatStore.getState().refreshInbox(); void useFriendsStore.getState().fetchFriends(); }, []);
  useEffect(() => { const timer = setTimeout(() => void useChatStore.getState().setInboxQuery(query), 200); return () => clearTimeout(timer); }, [query]);
  const pendingPeers = [...new Set(state.outbox.map(message => message.peerId))];
  const locale = i18n.language.startsWith('uz') ? 'uz' : 'en';
  const dates = useMemo(() => ({
    time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    day: new Intl.DateTimeFormat(locale, { month: locale === 'uz' ? '2-digit' : 'short', day: 'numeric' }),
  }), [locale]);
  const date = (value: string) => {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return parsed.toString();
    return parsed.toDateString() === new Date().toDateString()
      ? dates.time.format(parsed)
      : dates.day.format(parsed);
  };
  return <main className={'discovery duel arena reference-paper messenger' + (peerId ? ' messenger--conversation' : '')} id="messages-screen">
    <h1 className="sr-only">{t('chat.messages')}</h1>
    <div className="messenger__layout">
      <aside className="chat-sidebar" aria-label={t('chat.conversations')}>
        <header className="chat-sidebar__header">
          <button className="chat-icon-button" onClick={onBack} aria-label={t('common.back')}><ArrowLeftIcon size={21} /></button>
          <h2>{t('chat.messages')}</h2>
          <button className="chat-icon-button chat-icon-button--accent" onClick={() => setNewMessage(true)} aria-label={t('chat.newConversation')} title={t('chat.newConversation')}><EditIcon size={20} /></button>
        </header>
        <div className="chat-sidebar__tools">
          <label className="chat-search"><SearchIcon size={18} /><input type="search" value={query} maxLength={80} onChange={event => setQuery(event.target.value)}
            placeholder={t('chat.searchConversations')} aria-label={t('chat.searchConversations')} />
            {query && <button className="chat-icon-button" onClick={() => setQuery('')} aria-label={t('chat.clearSearch')}><XIcon size={17} /></button>}
          </label>
          <div className="chat-inbox__filters" role="group" aria-label={t('chat.inboxViews')}>
            {(['all', 'unread', 'archived'] as const).map(view => <button key={view} aria-pressed={state.inboxView === view}
              onClick={() => void state.setInboxView(view)}>{t('chat.views.' + view)}
              {view === 'archived' && state.archivedCount > 0 && <span aria-label={t('chat.archivedCount', { count: state.archivedCount })}>{state.archivedCount}</span>}
              {view === 'archived' && state.archivedAttention > 0 && <i className="chat-reminder" aria-label={t('chat.archivedAttention')} />}
            </button>)}
          </div>
          <div className="chat-sidebar__caption"><span>{t('chat.friendsOnly')}</span>
            <button className="chat-icon-button" disabled={state.inboxLoading || state.inboxLoadingMore} onClick={() => void state.refreshInbox()} aria-label={t('chat.refresh')} title={t('chat.refresh')}><RefreshIcon size={16} /></button>
          </div>
        </div>
        <ChatPreferenceFeedback />
        <div className="chat-sidebar__scroll">
          {pendingPeers.length > 0 && <section className="chat-unsent" aria-label={t('chat.unsent')}>
            <h3>{t('chat.unsent')}</h3>
            {pendingPeers.map(peer => <button key={peer} onClick={() => openMessages(peer)}>
              <span>{state.conversations.find(conversation => conversation.peerId === peer)?.peer.displayName || friends.find(friend => friend.id === peer)?.displayName || t('chat.conversation')}</span>
              <span>{t('chat.resume')} </span>
            </button>)}
          </section>}
          {state.inboxError && <div className="chat-banner" data-feedback="notice" role="alert">{t('chat.inboxFailed')}
            <button className="duel-text-button" onClick={() => void state.refreshInbox(state.inboxError === 'more')}>{t('common.retry')}</button>
          </div>}
          {!state.inboxLoaded && state.inboxLoading && <div className="chat-skeleton" role="status" aria-label={t('common.loading')}>{[0, 1, 2, 3, 4].map(n => <i key={n} />)}</div>}
          {state.inboxLoaded && !state.conversations.length && <div className="chat-empty chat-empty--inbox">
            <MessageIcon size={32} /><h3>{t(query ? 'chat.noSearchResults' : state.inboxView === 'all' ? 'chat.noMessages' : 'chat.emptyView.' + state.inboxView)}</h3>
            <p>{t(query ? 'chat.tryAnotherName' : state.inboxView === 'all' ? 'chat.noMessagesHint' : 'chat.emptyViewHint.' + state.inboxView)}</p>
            {!query && state.inboxView === 'all' && <button className="duel-button" onClick={() => setNewMessage(true)}>{t('chat.newConversation')}</button>}
          </div>}
          <ul className="chat-inbox__list" aria-label={t('chat.conversations')}>
            {state.conversations.map(conversation => <ConversationRow key={conversation.peerId}
              name={conversation.peer.displayName} unread={!!(conversation.unreadCount || conversation.unreadReminder)}
              selected={peerId === conversation.peerId} archived={!!conversation.archived}
              busy={!!state.preference?.saving || !!state.management?.saving} open={swipedPeer === conversation.peerId}
              onOpenChange={open => setSwipedPeer(open ? conversation.peerId : null)} onOpen={() => openMessages(conversation.peerId)}
              onMenu={anchor => setMenu({ conversation, anchor })}
              onArchive={() => { const current = { ...conversation, ...state.memberStates[conversation.peerId] }; void state.setPreference(current, 'archive', !current.archived); }}
              onDelete={() => state.prepareManagement({ ...conversation, ...state.memberStates[conversation.peerId] }, 'delete')}>
                <PlayerPortrait name={conversation.peer.displayName} src={conversation.peer.avatarUrl} />
                <span className="chat-inbox__text"><strong>{conversation.peer.displayName}</strong>
                  <span>{!conversation.lastMessage ? t('chat.emptyHistory') : <>{conversation.lastMessage.sender.userId === state.ownerId && !conversation.lastMessage.deletedAt && t('chat.youPrefix')}{preview(conversation.lastMessage)}</>}</span>
                </span>
                <span className="chat-inbox__meta">
                  {conversation.updatedAt && <time dateTime={conversation.updatedAt}>{date(conversation.updatedAt)}</time>}
                  <span className="chat-inbox__indicators">
                    {conversation.pinnedAt && <span role="img" aria-label={t('chat.pinned')}><PinIcon size={13} /></span>}
                    {isChatMuted(conversation, now + state.clockOffset) && <span role="img" aria-label={t('chat.muted')}><MuteIcon size={13} /></span>}
                    {conversation.unreadReminder && <i className="chat-reminder" aria-label={t('chat.unreadReminder')} />}
                  </span>
                  {conversation.unreadCount > 0 && <span className="chat-unread" aria-label={t('chat.unreadMessages', { count: conversation.unreadCount })}>{conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}</span>}
                </span>
            </ConversationRow>)}
          </ul>
          {state.nextCursor && <button className="duel-text-button chat-inbox__more" disabled={state.inboxLoading || state.inboxLoadingMore} onClick={() => void state.refreshInbox(true)}>
            {t(state.inboxLoadingMore ? 'common.loading' : 'chat.moreConversations')}
          </button>}
        </div>
      </aside>
      {peerId ? <ConversationScreen key={peerId} peerId={peerId} onOpenPlayer={onOpenPlayer} /> : <section className="chat-welcome">
        <div className="chat-welcome__art" aria-hidden="true"><span><MessageIcon size={44} /></span><i /><b /></div>
        <h2>{t('chat.welcomeTitle')}</h2><p>{t('chat.welcomeHint')}</p>
        <button className="duel-button" onClick={() => setNewMessage(true)}><EditIcon size={18} />{t('chat.newConversation')}</button>
        <small>{t('chat.friendsOnly')}</small>
      </section>}
    </div>
    {newMessage && <NewConversationDialog onClose={() => setNewMessage(false)} onFindFriends={onFindFriends} />}
    {menu && <ChatMenu title={menu.conversation.peer.displayName} anchor={menu.anchor} onClose={() => setMenu(null)} actions={menuActions} />}
    <ChatMuteDialog />
    <ChatManagementDialog />
  </main>;
}
