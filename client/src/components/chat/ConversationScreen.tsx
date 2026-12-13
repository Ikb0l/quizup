import { useAccent, useChange } from '../../hooks/useAccent';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useChatStore, type ChatMessage, type ReadingAnchor } from '../../stores/chatStore';
import { useReportStore } from '../../stores/reportStore';
import { useFriendsStore } from '../../stores/friendsStore';
import nakama from '../../shared/lib/nakama';
import { backToMessages } from '../../lib/chat-navigation';
import { PlayerPortrait, SocialDialog } from '../social/SocialUI';
import { ArrowLeftIcon, CheckIcon, CopyIcon, EditIcon, EmojiIcon, FlagIcon, MoreIcon, ReplyIcon, SearchIcon, SendIcon, TrashIcon, UserIcon, XIcon } from '../ui/Icons';
import { ChatMenu, type ChatMenuAction } from './ChatMenu';
import { MessageBubble } from './MessageBubble';
import { ChatPreferenceFeedback } from './ChatPreferenceFeedback';
import { useConversationActions } from './useConversationActions';
import { useChatReading } from './useChatReading';
import { ChatMessageSearch } from './ChatMessageSearch';
import { ChatEmojiPicker } from './ChatEmojiPicker';
import { insertChatEmoji } from '../../lib/chat-text';
import { findChatSticker } from '../../lib/chat-stickers';
import { useChatMessagePreview } from './useChatMessagePreview';
import { StickerArt } from './StickerArt';
import { QuickReactions, ReactionFeedback, ReactionParticipants } from './ChatReactions';

export function ConversationScreen({ peerId, onOpenPlayer }: { peerId: string; onOpenPlayer: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  // Reading anchors and inbox bookkeeping do not change the visible conversation.
  const state = useChatStore(useShallow(state => ({
    ownerId: state.ownerId, conversation: state.conversation, messages: state.messages, outbox: state.outbox,
    drafts: state.drafts, replyTarget: state.replyTarget, mutation: state.mutation, management: state.management,
    reaction: state.reaction, clockOffset: state.clockOffset, loading: state.loading, replyUnavailable: state.replyUnavailable,
    replyLoading: state.replyLoading, replyId: state.replyId, syncError: state.syncError, navigationError: state.navigationError,
    readError: state.readError, error: state.error, nextBefore: state.nextBefore, loadingMore: state.loadingMore,
    moreError: state.moreError, firstUnreadSequence: state.firstUnreadSequence, scrollTarget: state.scrollTarget, nextAfter: state.nextAfter,
    entryLastSequence: state.entryLastSequence, draftStorageFailed: state.draftStorageFailed, storageFailed: state.storageFailed, muteTarget: state.muteTarget,
    navigate: state.navigate, setReply: state.setReply, changeMessage: state.changeMessage, send: state.send,
    clearMutation: state.clearMutation, prepareManagement: state.prepareManagement, discardDraft: state.discardDraft, sync: state.sync,
    open: state.open, retry: state.retry, dismissRetry: state.dismissRetry, setDraft: state.setDraft,
    refreshInbox: state.refreshInbox,
  })));
  const preview = useChatMessagePreview();
  const [announcement, setAnnouncement] = useState<{ ownerId: string; peerId: string; key: number; text: string } | null>(null);
  const announcementCopy = useRef({ t, preview });
  useLayoutEffect(() => { announcementCopy.current = { t, preview }; }, [t, preview]);
  const reportOpen = useReportStore(s => !!s.target);
  const [connection, setConnection] = useState(nakama.getConnectionState());
  const [blocking, setBlocking] = useState(false), [blockBusy, setBlockBusy] = useState(false), [blockError, setBlockError] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false), [hasResults, setHasResults] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [reactionTargetId, setReactionTargetId] = useState<string | null>(null), [reactionPeopleId, setReactionPeopleId] = useState<string | null>(null);
  const emojiSelection = useRef<{ start: number; end: number; body: string; epoch: number; editId?: string }>({ start: 0, end: 0, body: '', epoch: 0 });
  const [returnAnchor, setReturnAnchor] = useState<ReadingAnchor | null>(null);
  const [menu, setMenu] = useState<{ message?: ChatMessage; anchor: DOMRect } | null>(null);
  const [editingSelection, setEditing] = useState<ChatMessage | null>(null), [editDraft, setEditDraft] = useState('');
  const [deletingSelection, setDeleting] = useState<ChatMessage | null>(null), [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const composer = useRef<HTMLTextAreaElement>(null);
  const friends = useFriendsStore(s => s.friends);
  const friend = friends.find(candidate => candidate.id === peerId);
  const heading = useRef<HTMLHeadingElement>(null);
  const locale = i18n.language.startsWith('uz') ? 'uz' : 'en';
  const dates = useMemo(() => ({
    time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }),
    day: new Intl.DateTimeFormat(locale, { year: 'numeric', month: locale === 'uz' ? '2-digit' : 'short', day: 'numeric' }),
  }), [locale]);
  const conversation = state.conversation;
  const conversationActions = useConversationActions(conversation, true);
  const editing = editingSelection && state.messages.some(message => message.id === editingSelection.id && !message.deletedAt) ? editingSelection : null;
  const deleting = deletingSelection && state.messages.some(message => message.id === deletingSelection.id && !message.deletedAt) ? deletingSelection : null;
  const selected = menu?.message && state.messages.find(message => message.id === menu.message!.id);
  const reactionTarget = state.messages.find(message => message.id === reactionTargetId && !message.deletedAt);
  const reactionPeople = state.messages.find(message => message.id === reactionPeopleId && !message.deletedAt);
  const menuVisible = !!menu && (!menu.message || !!selected);
  const pending = useMemo(() => state.outbox.filter(message => message.peerId === peerId), [state.outbox, peerId]);
  const draft = editing ? editDraft : state.drafts[peerId] || '';
  const reply = state.replyTarget;
  const actionBusy = !!state.mutation?.saving || !!state.management?.saving || !!state.reaction?.saving;
  const editingExpired = !!editing && now + state.clockOffset >= Date.parse(editing.createdAt) + 900000;
  const actionError = state.mutation?.error;
  const name = conversation?.peer.displayName || t('chat.conversation');
  const canSend = conversation?.permission === 'allowed';
  const sending = pending.some(message => message.status === 'sending');
  const submitDisabled = !canSend || state.loading || sending || actionBusy || !draft.trim() || state.outbox.length >= 20 || state.replyUnavailable || state.replyLoading || !!reply?.deletedAt || editingExpired || actionError === 'changed';
  const time = (value: string) => {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? parsed.toString() : dates.time.format(parsed);
  };
  useLayoutEffect(() => {
    void useChatStore.getState().open(peerId);
    heading.current?.focus({ preventScroll: true });
    return () => useChatStore.getState().close();
  }, [peerId, state.ownerId]);
  useEffect(() => nakama.onConnectionStateChange(setConnection), []);
  useEffect(() => {
    return useChatStore.subscribe((current, previous) => {
      if (current.ownerId !== previous.ownerId || current.peerId !== previous.peerId) { setAnnouncement(null); return; }
      if (document.hidden || !current.ownerId
        || current.peerId !== peerId || previous.peerId !== peerId || current.loading || previous.loading
        || !current.conversation || !previous.conversation) return;
      const previousSequence = previous.conversation.lastSequence;
      if (current.conversation.lastSequence <= previousSequence) return;
      const incoming = current.messages.filter(message => message.sequence > previousSequence
        && message.sender.userId !== current.ownerId && !message.deletedAt);
      const latest = current.conversation.lastMessage;
      // New messages may be outside the loaded reading interval.
      if (!incoming.length && latest && latest.sequence > previousSequence
        && latest.sender.userId !== current.ownerId && !latest.deletedAt) incoming.push(latest);
      if (!incoming.length) return;
      const copy = announcementCopy.current;
      setAnnouncement({ ownerId: current.ownerId, peerId, key: current.conversation.lastSequence, text: incoming.length === 1
        ? copy.t('chat.incomingAnnouncement', { name: incoming[0].sender.displayName, message: copy.preview(incoming[0]) })
        : copy.t('chat.incomingAnnouncementMany', { name: current.conversation.peer.displayName, count: incoming.length }) });
    });
  }, [peerId, state.ownerId]);
  useEffect(() => useChatStore.subscribe((current, previous) => {
    if ((current.memberStates[peerId]?.draftEpoch ?? 0) <= (previous.memberStates[peerId]?.draftEpoch ?? 0)) return;
    setEmojiOpen(false); setReactionTargetId(null); setReactionPeopleId(null); setEditing(null); setDeleting(null); setMenu(null);
    if (emojiOpen) { setNotice(t('chat.draftChanged')); requestAnimationFrame(() => composer.current?.focus({ preventScroll: true })); }
  }), [peerId, emojiOpen, t]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 3500); return () => clearTimeout(timer); }, [notice]);
  useLayoutEffect(() => {
    const element = composer.current;
    if (element) { element.style.height = 'auto'; element.style.height = Math.min(144, Math.max(46, element.scrollHeight)) + 'px'; }
  }, [draft, editing, state.replyId]);
  useEffect(() => { if (editing) composer.current?.focus(); }, [editing]);
  const { scroll: scrollRef, atBottom, capture: captureReading, load: loadReading, latest: jumpToLatest, onScroll: onReadingScroll, retryRead } = useChatReading(peerId, reportOpen || blocking || menuVisible || !!deleting || !!state.management || !!state.muteTarget || searchOpen || emojiOpen || !!reactionTarget || !!reactionPeople);
  const accent = useAccent();
  const context = state.ownerId + ':' + peerId;
  // Loading an older page, revisiting a search result or reopening a thread
  // never advances the conversation's last server sequence.
  const lastSequence = !state.loading ? conversation?.lastSequence : undefined;
  useChange(context, lastSequence, previous => {
    if (previous == null || lastSequence == null || lastSequence !== previous + 1 ||
        !atBottom || state.loadingMore || state.nextAfter != null || searchOpen) return;
    const message = state.messages.at(-1);
    if (message?.sequence !== lastSequence || message.deletedAt || message.kind === 'sticker') return;
    accent(scrollRef.current?.querySelector('[data-sequence="' + lastSequence + '"]'), 'message');
  });
  useChange(context, state.messages, previous => {
    if (!previous.length || state.loading || state.loadingMore || searchOpen) return;
    const byId = new Map(previous.map(message => [message.id, message]));
    for (const message of state.messages) {
      const old = byId.get(message.id);
      if (!old || !message.reactions?.length || old.reactions === message.reactions || message.deletedAt) continue;
      const added = message.reactions.find(reaction => !old.reactions?.some(prior =>
        prior.userId === reaction.userId && prior.emoji === reaction.emoji));
      if (!added) continue;
      const participants = message.reactions.filter(person => person.emoji === added.emoji);
      const group = [...new Set(message.reactions.map(person => person.emoji))].indexOf(added.emoji);
      const row = scrollRef.current?.querySelector('[data-sequence="' + message.sequence + '"]');
      const faces = row?.querySelectorAll('.chat-reaction__faces')[group];
      accent(faces?.children[participants.indexOf(added)], 'gold');
    }
  });
  const navigate = state.navigate;
  const jump = useCallback(async (id: string, fromSearch = false) => {
    if (editing || actionBusy) return;
    const previous = captureReading();
    if (await navigate({ id })) {
      if (!returnAnchor && previous) setReturnAnchor(previous);
      if (fromSearch) { setHasResults(true); setSearchOpen(false); }
    }
  }, [editing, actionBusy, captureReading, navigate, returnAnchor]);
  const jumpToMessage = useCallback((id: string) => { void jump(id); }, [jump]);
  const showReactionPeople = useCallback((message: ChatMessage) => setReactionPeopleId(message.id), []);
  const showMessageOptions = useCallback((message: ChatMessage, anchor: DOMRect) => setMenu({ message, anchor }), []);
  const setReply = state.setReply;
  const replyToMessage = useCallback((message: ChatMessage) => {
    setReply(message.id);
    composer.current?.focus();
  }, [setReply]);
  const history = useMemo(() => state.messages.map((message, index) => {
    const own = message.sender.userId === state.ownerId;
    const created = new Date(message.createdAt);
    const previous = state.messages[index - 1];
    const newDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
    return <Fragment key={message.id}>
      {newDay && <li className="chat-thread__date"><time dateTime={message.createdAt}>{Number.isNaN(created.getTime()) ? created.toString() : dates.day.format(created)}</time></li>}
      {message.sequence === state.firstUnreadSequence && <li className="chat-thread__unread">{t('chat.newMessagesDivider')}</li>}
      <MessageBubble message={message} own={own} highlighted={message.id === state.scrollTarget?.id && state.scrollTarget?.highlight}
        onReactions={showReactionPeople}
        onJump={!editing && !actionBusy ? jumpToMessage : undefined} grouped={!!previous && !newDay && previous.sender.userId === message.sender.userId
        && Date.parse(message.createdAt) - Date.parse(previous.createdAt) < 120000}
        onReply={canSend && !message.deletedAt ? replyToMessage : undefined}
        onOptions={showMessageOptions} />
    </Fragment>;
  }), [state.messages, state.ownerId, state.firstUnreadSequence, state.scrollTarget, dates, t, showReactionPeople, editing, actionBusy, jumpToMessage, canSend, replyToMessage, showMessageOptions]);
  const closeSearch = () => { setSearchOpen(false); composer.current?.focus({ preventScroll: true }); };
  const closeEmoji = () => {
    setEmojiOpen(false);
    requestAnimationFrame(() => { composer.current?.focus({ preventScroll: true }); composer.current?.setSelectionRange(emojiSelection.current.start, emojiSelection.current.end); });
  };
  const closeReaction = () => {
    const id = reactionTargetId; setReactionTargetId(null);
    requestAnimationFrame(() => (document.querySelector('[data-message-id="' + id + '"] .chat-message__options') as HTMLButtonElement | null)?.focus({ preventScroll: true }));
  };
  const insertEmoji = (emoji: string) => {
    const saved = emojiSelection.current, current = useChatStore.getState();
    if (saved.epoch !== (current.conversation?.draftEpoch ?? 0) || saved.editId && !current.messages.some(message => message.id === saved.editId && !message.deletedAt)) {
      setNotice(t('chat.draftChanged')); closeEmoji(); return false;
    }
    const result = insertChatEmoji(saved.body, saved.start, saved.end, emoji);
    if (!result) return false;
    if (editing) setEditDraft(result.body); else current.setDraft(result.body);
    emojiSelection.current = { ...saved, body: result.body, start: result.caret, end: result.caret };
    return true;
  };
  const submit = async () => {
    if (submitDisabled) return;
    if (editing) {
      if (!editingExpired && draft.trim() && await state.changeMessage(editing, 'edit', draft)) { setEditing(null); setEditDraft(''); composer.current?.focus(); }
      return;
    }
    await state.send(); await jumpToLatest(); composer.current?.focus();
  };
  const own = selected?.sender.userId === state.ownerId;
  const withinWindow = selected && now + state.clockOffset < Date.parse(selected.createdAt) + 900000;
  const menuActions: ChatMenuAction[] = selected ? [
    ...(!selected.deletedAt && selected.reactions?.length ? [{ label: t('chat.seeReactions'), icon: <EmojiIcon size={19} />, run: () => setReactionPeopleId(selected.id) }] : []),
    ...(canSend && !selected.deletedAt ? [{ label: t('chat.reply'), icon: <ReplyIcon size={19} />, run: () => { state.setReply(selected.id); composer.current?.focus(); } }] : []),
    ...(!selected.deletedAt && selected.kind !== 'sticker' ? [{ label: t('chat.copy'), icon: <CopyIcon size={19} />, run: () => {
      if (!navigator.clipboard) { setNotice(t('chat.copyFailed')); return; }
      void navigator.clipboard.writeText(selected.body).then(() => setNotice(t('chat.copied')), () => setNotice(t('chat.copyFailed')));
    } }] : []),
    ...(own && withinWindow && !selected.deletedAt && selected.kind !== 'sticker' && canSend ? [{ label: t('chat.edit'), icon: <EditIcon size={19} />, run: () => { state.clearMutation(); state.setReply(null); setEditing(selected); setEditDraft(selected.body); } }] : []),
    ...(!own && !selected.deletedAt ? [{ label: t('chat.report'), icon: <FlagIcon size={19} />, run: () => { void useReportStore.getState().open({ kind: 'player', targetUserId: peerId, messageId: selected.id, subject: preview(selected) }); } }] : []),
    ...(conversation?.id ? [{ label: t('chat.removeMessage'), icon: <TrashIcon size={19} />, destructive: true, run: () => state.prepareManagement(conversation, 'hide_message', selected.id) }] : []),
    ...(own && withinWindow && !selected.deletedAt ? [{ label: t('chat.deleteForEveryone'), icon: <TrashIcon size={19} />, destructive: true, run: () => { state.clearMutation(); setDeleting(selected); } }] : []),
  ] : [
    ...(conversation?.permission !== 'unavailable' ? [{ label: t('chat.viewProfile'), icon: <UserIcon size={19} />, run: () => onOpenPlayer(peerId) }] : []),
    ...conversationActions,
    ...(!editing && (draft || state.replyId) ? [{ label: t('chat.discardDraft'), icon: <TrashIcon size={19} />, run: () => state.discardDraft() }] : []),
    { label: t('chat.block'), icon: <FlagIcon size={19} />, destructive: true, run: () => { setBlockError(false); setBlocking(true); } },
  ];
  return <section className="chat-thread" id="conversation-screen">
    <div className="sr-only" aria-live="polite" aria-atomic="true" data-chat-announcer>
      {announcement?.ownerId === state.ownerId && announcement?.peerId === peerId && <span key={announcement.key}>{announcement.text}</span>}
    </div>
    <div className="chat-thread__wrap">
      <header className="chat-thread__header">
        <h2 ref={heading} tabIndex={-1} className="sr-only">{t('chat.conversationWith', { name })}</h2>
        <button className="chat-icon-button chat-thread__back" onClick={backToMessages} aria-label={t('chat.backToMessages')}><ArrowLeftIcon size={22} /></button>
        <button className="chat-thread__person" disabled={!conversation || conversation.permission === 'unavailable'} onClick={() => onOpenPlayer(peerId)} aria-label={t('chat.openProfile', { name })}>
          <PlayerPortrait name={name} src={conversation?.peer.avatarUrl} />
          <span><strong>{name}</strong><small className={friend?.online && canSend ? 'chat-thread__online' : ''}>{t(canSend && friend?.online ? 'chat.online' : canSend ? 'chat.friendsOnly' : 'chat.conversation')}</small></span>
        </button>
        {conversation?.id && <button className="chat-icon-button" aria-label={t('chat.searchMessages')} disabled={!!editing || actionBusy || state.loading} onClick={() => setSearchOpen(true)}><SearchIcon size={21} /></button>}
        {conversation && <button className="chat-icon-button" aria-label={t('chat.conversationOptions')} onClick={event => setMenu({ anchor: event.currentTarget.getBoundingClientRect() })}><MoreIcon size={23} /></button>}
      </header>
      <ChatMessageSearch key={state.ownerId + ':' + peerId} active={searchOpen} onClose={closeSearch} onJump={id => jump(id, true)} />
      <ChatPreferenceFeedback thread />
      <ReactionFeedback />
      {connection !== 'connected' && <p className="chat-banner" role="status">{t('chat.reconnecting')}</p>}
      {state.syncError && <div className="chat-banner" data-feedback="notice" role="alert">{t('chat.syncFailed')} <button className="duel-text-button" onClick={() => void state.sync()}>{t('common.retry')}</button></div>}
      {notice && <p className="chat-banner" role="status">{notice}</p>}
      {state.navigationError && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.errors.' + state.navigationError)}</p>}
      {(returnAnchor || hasResults) && !searchOpen && <div className="chat-thread__return">
        {returnAnchor && <button className="duel-text-button" disabled={state.loading || !!editing} onClick={async () => { if (await state.navigate(returnAnchor)) setReturnAnchor(null); }}>{t('chat.returnToReading')}</button>}
        {hasResults && <button className="duel-text-button" disabled={!!editing} onClick={() => setSearchOpen(true)}>{t('chat.backToResults')}</button>}
      </div>}
      {state.readError && <div className="chat-banner" data-feedback="notice" role="alert">{t('chat.readFailed')} <button className="duel-text-button" onClick={retryRead}>{t('common.retry')}</button></div>}
      <div className="chat-thread__scroll" ref={scrollRef} onScroll={onReadingScroll} hidden={searchOpen}>
        {state.loading && <p className="chat-status" role="status">{t('common.loading')}</p>}
        {state.error && <div className="chat-empty" data-feedback="notice" role="alert"><p>{t('chat.errors.' + state.error)}</p><button className="duel-button duel-button--secondary" onClick={() => void state.open(peerId)}>{t('common.retry')}</button></div>}
        {state.nextBefore != null && <button className="duel-text-button chat-thread__older" disabled={state.loadingMore} onClick={() => loadReading('older')}>{t(state.loadingMore ? 'common.loading' : 'chat.olderMessages')}</button>}
        {state.moreError && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.olderFailed')}</p>}
        {!state.loading && !state.error && !state.messages.length && !pending.length && <div className="chat-empty chat-empty--thread"><PlayerPortrait name={name} src={conversation?.peer.avatarUrl} /><h3>{t('chat.sayHello')}</h3><p>{t('chat.sayHelloHint', { name })}</p></div>}
        <ol className="chat-thread__messages" aria-label={t('chat.messageHistory')}>
          {history}
          {pending.map(message => <li key={message.requestId} className={'chat-message chat-message--own chat-message--pending' + (message.kind === 'sticker' ? ' chat-message--sticker' : '')}>
            <div className={'chat-message__bubble' + (message.kind === 'sticker' ? ' chat-message__bubble--sticker' : '')}>{message.kind === 'sticker' ? <StickerArt sticker={findChatSticker(message.stickerId, message.stickerVersion)} /> : <p dir="auto">{message.body}</p>}
              <div className="chat-message__meta" role="status"><time dateTime={message.createdAt}>{time(message.createdAt)}</time><span>{t(message.status === 'sending' ? 'chat.sending' : 'chat.notConfirmed')}</span></div>
              {message.status === 'failed' && <div className="chat-message__retry"><p>{t('chat.errors.' + (message.error || 'connection'))}</p>
                <button className="duel-text-button" onClick={() => void state.retry(message.requestId)}>{t('common.retry')}</button>
                <button className="duel-text-button" onClick={() => state.dismissRetry(message.requestId)}>{t('chat.dismissRetry')}</button>
              </div>}
            </div>
          </li>)}
        </ol>
        {state.nextAfter != null && <button className="duel-text-button chat-thread__older" disabled={state.loadingMore} onClick={() => loadReading('newer')}>{t(state.loadingMore ? 'common.loading' : 'chat.newerMessages')}</button>}
      </div>
      {!searchOpen && (!atBottom || state.nextAfter != null) && <button className="chat-thread__latest" disabled={state.loading} onClick={() => void jumpToLatest()}>{t((conversation?.lastSequence ?? 0) > state.entryLastSequence ? 'chat.newMessagesCount' : 'chat.latestMessages', { count: (conversation?.lastSequence ?? 0) - state.entryLastSequence })} ↓</button>}
      {conversation && !canSend && <p className="chat-banner" role="status">{t(conversation.permission === 'friends_required' ? 'chat.friendshipEnded' : 'chat.chatUnavailable')}</p>}
      {state.draftStorageFailed && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.draftStorageFailed')}</p>}
      {state.storageFailed && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.storageFailed')}</p>}
      {state.outbox.length >= 20 && <p className="chat-banner" role="status">{t('chat.outboxFull')}</p>}
      <form className="chat-composer" hidden={searchOpen} onSubmit={event => { event.preventDefault(); void submit(); }}>
        {(editing || state.replyId) && <div className="chat-composer__context">
          {editing ? <EditIcon size={20} /> : <ReplyIcon size={20} />}<span><strong>{editing ? t('chat.editingMessage') : reply ? t('chat.replyingTo', { name: reply.sender.userId === state.ownerId ? t('chat.you') : reply.sender.displayName }) : t('chat.reply')}</strong>
            <small>{editing ? t(editingExpired ? 'chat.editWindowEnded' : 'chat.editWindow') : state.replyLoading ? t('common.loading') : state.replyUnavailable ? t('chat.savedReplyUnavailable') : reply ? preview(reply) : ''}</small></span>
          <button type="button" className="chat-icon-button" disabled={actionBusy} aria-label={t('common.cancel')} onClick={() => { setEditing(null); state.setReply(null); state.clearMutation(); }}><XIcon size={19} /></button>
        </div>}
        {editing && actionError && <div className="chat-composer__error" data-feedback="notice" role="alert">{t('chat.errors.' + actionError)}
          {actionError === 'changed' && <button type="button" className="duel-text-button" onClick={() => {
            const current = state.messages.find(message => message.id === editing.id);
            if (current) { setEditing(current); setEditDraft(current.body); state.clearMutation(); }
          }}>{t('chat.loadLatestEdit')}</button>}
        </div>}
        <button className="chat-icon-button chat-composer__emoji" type="button" disabled={!canSend || state.loading || actionBusy} aria-label={t('chat.openEmoji')} onClick={() => {
          emojiSelection.current = { start: composer.current?.selectionStart ?? draft.length, end: composer.current?.selectionEnd ?? draft.length,
            body: draft, epoch: conversation?.draftEpoch ?? 0, editId: editing?.id }; setEmojiOpen(true);
        }}><EmojiIcon size={24} /></button>
        <label className="sr-only" htmlFor="chat-message-input">{t(editing ? 'chat.editingMessage' : 'chat.writeMessage')}</label>
        <textarea ref={composer} id="chat-message-input" rows={1} value={draft} disabled={!canSend || state.loading || actionBusy}
          placeholder={t('chat.writeMessage')} onChange={event => { if (event.target.value.length > 2000) { setNotice(t('chat.messageTooLong')); return; }
            if (editing) setEditDraft(event.target.value); else state.setDraft(event.target.value); }}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia('(pointer: coarse)').matches) { event.preventDefault(); void submit(); } }} />
        <button className="chat-send" type="submit" aria-label={t(editing ? 'chat.saveEdit' : sending ? 'chat.sending' : 'chat.send')}
          disabled={submitDisabled}>
          {editing ? <CheckIcon size={23} /> : <SendIcon size={22} />}
        </button>
        {draft.length > 1800 && <small className="chat-composer__count">{draft.length}/2000</small>}
      </form>
      {emojiOpen && state.ownerId && <ChatEmojiPicker ownerId={state.ownerId} onSelect={insertEmoji} onClose={closeEmoji}
        onSendSticker={!editing ? async sticker => {
          const current = useChatStore.getState();
          if (emojiSelection.current.epoch !== (current.conversation?.draftEpoch ?? 0)) { setNotice(t('chat.draftChanged')); closeEmoji(); return false; }
          return current.sendSticker(sticker.id, sticker.version);
        } : undefined} />}
      {reactionTarget && state.ownerId && <ChatEmojiPicker ownerId={state.ownerId} reaction onClose={closeReaction} onSelect={emoji => {
        const current = useChatStore.getState(), message = current.messages.find(message => message.id === reactionTarget.id);
        if (message && !message.deletedAt) void current.changeReaction(message.id, message.reactions?.find(reaction => reaction.userId === current.ownerId)?.emoji === emoji ? null : emoji);
        return true;
      }} />}
      {reactionPeople && <ReactionParticipants message={reactionPeople} onClose={() => setReactionPeopleId(null)} />}
      {menu && menuVisible && <ChatMenu title={t(selected ? 'chat.messageOptions' : 'chat.conversationOptions')} preview={selected ? preview(selected) : undefined}
        reactions={selected && !selected.deletedAt ? <QuickReactions message={selected} onChoose={emoji => {
          setMenu(null); setTimeout(() => void useChatStore.getState().changeReaction(selected.id, emoji), 0);
        }} onMore={() => { setMenu(null); setTimeout(() => setReactionTargetId(selected.id), 0); }} /> : undefined}
        anchor={menu.anchor} actions={menuActions} hint={own ? t(withinWindow ? 'chat.editWindow' : 'chat.editWindowEnded') : undefined} onClose={() => setMenu(null)} />}
      {deleting && <SocialDialog title={t('chat.deleteTitle')} onClose={() => { setDeleting(null); state.clearMutation(); }} busy={actionBusy}
        footer={<button className="duel-button duel-button--wide" disabled={actionBusy} onClick={async () => {
          if (await state.changeMessage(deleting, 'delete')) { setDeleting(null); if (editing?.id === deleting.id) setEditing(null); }
        }}>{t(actionBusy ? 'common.loading' : 'chat.deleteForEveryone')}</button>}>
        <p>{t('chat.deleteHint')}</p><blockquote className="chat-delete-preview">{preview(deleting)}</blockquote>
        {actionError && <p data-feedback="notice" role="alert" className="chat-action-error">{t('chat.errors.' + actionError)}</p>}
      </SocialDialog>}
      {blocking && <SocialDialog title={t('social.blockTitle', { name })} onClose={() => setBlocking(false)} busy={blockBusy}
        footer={<button className="duel-button duel-button--wide duel-button--danger" disabled={blockBusy} onClick={async () => {
          if (blockBusy) return; setBlockBusy(true); setBlockError(false);
          useFriendsStore.getState().clearError();
          await useFriendsStore.getState().blockUser(peerId);
          await state.sync();
          if (useFriendsStore.getState().error) setBlockError(true);
          else { setBlocking(false); void state.refreshInbox(); }
          setBlockBusy(false);
        }}>{t(blockBusy ? 'common.loading' : 'social.block')}</button>}>
        <p>{t('chat.blockHint')}</p>{blockError && <p data-feedback="notice" role="alert">{t('chat.blockFailed')}</p>}
      </SocialDialog>}
    </div>
  </section>;
}
