import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import { clearChatDrafts, loadChatDrafts, saveChatDraft } from '../lib/chat-drafts';
import { clearChatExpressionPreferences, loadChatExpressionPreferences, saveChatExpressionPreferences } from '../lib/chat-expression-storage';
import { findChatSticker, stickerKey, type ChatSticker } from '../lib/chat-stickers';

export interface ChatIdentity { userId: string; username: string; displayName: string; avatarUrl?: string }
export interface ChatReply { id: string; sequence?: number; sender?: ChatIdentity; body?: string; deletedAt?: string | null; version?: number; unavailable?: boolean; kind?: 'text' | 'sticker'; sticker?: ChatSticker | null }
export interface ChatReaction { userId: string; displayName: string; emoji: string; version: number }
export interface ChatMessage {
  id: string; conversationId: string; sequence: number; requestId: string;
  sender: ChatIdentity; body: string; createdAt: string;
  version?: number; changeRevision?: number; editedAt?: string | null; deletedAt?: string | null;
  replyTo?: ChatReply | null;
  kind?: 'text' | 'sticker'; sticker?: ChatSticker | null; reactions?: ChatReaction[]; myReactionVersion?: number;
}
export interface Conversation {
  id: string | null; peerId: string; peer: ChatIdentity; permission: 'allowed' | 'friends_required' | 'unavailable';
  lastSequence: number; readSequence: number; unreadCount: number; lastMessage: ChatMessage | null; updatedAt: string | null;
  lastRevision?: number;
  stateVersion?: number; clearedThrough?: number; draftEpoch?: number; inboxHidden?: boolean;
  archived?: boolean; pinnedAt?: string | null; muted?: boolean; mutedUntil?: string | null; unreadReminder?: boolean;
}
type MemberState = Pick<Conversation, 'peerId' | 'stateVersion' | 'clearedThrough' | 'draftEpoch' | 'inboxHidden' | 'archived' | 'pinnedAt' | 'muted' | 'mutedUntil' | 'unreadReminder'>;
interface ChatPage { conversation: Conversation; messages: ChatMessage[]; removedIds?: string[]; nextBefore: number | null; nextAfter: number | null; nextChange?: number | null; serverTime?: string }
interface ContextPage extends ChatPage { available?: boolean; targetId?: string | null; firstUnreadSequence?: number | null; readBase?: number; range?: { start: number; end: number } }
export interface ReadingAnchor { id: string; sequence: number; offset: number }
interface InboxPage { conversations: Conversation[]; states?: MemberState[]; unreadCount: number; nextCursor: string | null; archivedCount?: number; archivedAttention?: number; serverTime?: string }
export interface PendingMessage { peerId: string; requestId: string; body: string; createdAt: string; status: 'sending' | 'failed'; error: string | null; replyToId?: string; kind?: 'text' | 'sticker'; stickerId?: string; stickerVersion?: number }
interface ReactionMutation { peerId: string; messageId: string; requestId: string; version: number; emoji: string | null; saving: boolean; error: string | null }
interface MessageMutation { peerId: string; messageId: string; requestId: string; version: number; action: 'edit' | 'delete'; body: string; saving: boolean; error: string | null }
export type ChatManagementAction = 'hide_message' | 'clear' | 'delete' | 'restore';
interface ChatManagement { peerId: string; requestId: string; version: number; action: ChatManagementAction; through?: number; messageId?: string; saving: boolean; error: string | null; name: string }
export type ChatPreferenceAction = 'archive' | 'pin' | 'mute' | 'reminder' | 'read';
interface ChatPreference { peerId: string; requestId: string; version: number; action: ChatPreferenceAction; value: string | boolean | null; through?: number; saving: boolean; error: string | null }
interface ChatState {
  ownerId: string | null; conversations: Conversation[]; unreadCount: number; nextCursor: string | null;
  inboxLoading: boolean; inboxLoadingMore: boolean; inboxLoaded: boolean; inboxError: 'initial' | 'more' | null;
  peerId: string | null; conversation: Conversation | null; messages: ChatMessage[]; nextBefore: number | null; nextAfter: number | null;
  historyRange: { start: number; end: number }; readBase: number; firstUnreadSequence: number | null;
  readingAnchors: Record<string, ReadingAnchor>; scrollTarget: { id: string | null; offset: number; serial: number; latest?: boolean; highlight?: boolean } | null;
  navigationError: string | null; entryLastSequence: number; replyTarget: ChatMessage | null;
  draftReplies: Record<string, string>; draftStorageFailed: boolean; replyUnavailable: boolean; replyLoading: boolean;
  loading: boolean; loadingMore: boolean; syncing: boolean; syncedThrough: number; error: string | null; moreError: boolean; syncError: boolean;
  drafts: Record<string, string>; outbox: PendingMessage[]; storageFailed: boolean; readPending: boolean; readError: boolean;
  syncedRevision: number | null; clockOffset: number; replyId: string | null; mutation: MessageMutation | null;
  reaction: ReactionMutation | null;
  inboxQuery: string;
  memberStates: Record<string, MemberState>; removedMessageIds: string[]; management: ChatManagement | null;
  inboxView: 'all' | 'unread' | 'archived'; archivedCount: number; archivedAttention: number; preference: ChatPreference | null; muteTarget: Conversation | null;
  setOwner: (id: string | null, preserveOutbox?: boolean) => void;
  refreshInbox: (append?: boolean) => Promise<void>;
  open: (peerId: string) => Promise<void>; close: () => void; loadOlder: () => Promise<void>; loadNewer: () => Promise<void>; sync: () => Promise<void>;
  navigate: (target: 'latest' | ReadingAnchor | { id: string }) => Promise<boolean>; rememberAnchor: (anchor: ReadingAnchor) => void;
  setDraft: (body: string) => void; send: () => Promise<void>; retry: (requestId: string) => Promise<void>;
  sendSticker: (id: string, version: number) => Promise<boolean>;
  changeReaction: (messageId: string, emoji: string | null) => Promise<boolean>; retryReaction: () => Promise<boolean>; dismissReaction: () => void;
  dismissRetry: (requestId: string) => void; markRead: (sequence: number, firstVisible?: number) => Promise<void>;
  setReply: (messageId: string | null) => void;
  resolveReply: () => Promise<void>; discardDraft: () => void;
  changeMessage: (message: ChatMessage, action: 'edit' | 'delete', body?: string) => Promise<boolean>;
  clearMutation: () => void; setInboxQuery: (query: string) => Promise<void>;
  prepareManagement: (conversation: Conversation, action: ChatManagementAction, messageId?: string) => void;
  cancelManagement: () => void; confirmManagement: () => Promise<boolean>;
  setInboxView: (view: 'all' | 'unread' | 'archived') => Promise<void>;
  setPreference: (conversation: Conversation, action: ChatPreferenceAction, value?: string | boolean | null) => Promise<boolean>;
  retryPreference: () => Promise<boolean>; dismissPreference: () => void; setMuteTarget: (conversation: Conversation | null) => void;
}
const emptyView = { peerId: null, conversation: null, messages: [], nextBefore: null, nextAfter: null, loading: false, loadingMore: false,
  historyRange: { start: 1, end: 0 }, readBase: 0, firstUnreadSequence: null, scrollTarget: null, navigationError: null, entryLastSequence: 0, replyTarget: null,
  replyUnavailable: false, replyLoading: false,
  syncing: false, syncedThrough: 0, syncedRevision: null, clockOffset: 0, replyId: null, mutation: null, reaction: null, removedMessageIds: [],
  error: null, moreError: false, syncError: false, readPending: false, readError: false };
let accountEpoch = 0, viewEpoch = 0, inboxEpoch = 0, inboxDirty = false, syncDirty = false;
const outboxKey = (owner: string) => 'bk-chat-outbox:' + owner;
const errorKey = (error: unknown) => {
  const message = String((error as Error)?.message || '');
  return message.includes('15 minute window ended') ? 'expired' : message.includes('Chat changed') ? 'chatChanged' : message.includes('Message changed') ? 'changed'
    : message.includes('Reaction changed') ? 'reactionChanged' : message.includes('Invalid reaction') ? 'invalidReaction'
    : message.includes('Sticker unavailable') || message.includes('Invalid sticker') ? 'stickerUnavailable'
    : message.includes('Message deleted') || message.includes('Message unavailable') ? 'messageUnavailable'
    : message.includes('Reply unavailable') ? 'replyUnavailable'
    : message.includes('Pin limit') ? 'pinLimit' : message.includes('Unarchive') ? 'unarchiveFirst'
    : message.includes('Mutual friends required') ? 'friendsRequired' : message.includes('Chat unavailable') ? 'unavailable'
    : message.includes('Message limit reached') ? 'rateLimit' : message.includes('Invalid message') ? 'invalidMessage' : 'connection';
};
const mergeMessages = (current: ChatMessage[], incoming: ChatMessage[], changes: ChatMessage[] = []) => {
  const messages = new Map(current.map(message => [message.id, message]));
  // A reply can quote an original from a different history page. Use its
  // revision without inserting that original into the visible reading range.
  const originals = new Map(changes.map(message => [message.id, message]));
  incoming.forEach(message => {
    const previous = messages.get(message.id);
    if (!previous || (message.version || 1) > (previous.version || 1) || (message.version || 1) === (previous.version || 1)
      && (message.changeRevision ?? 0) >= (previous.changeRevision ?? 0)) {
      const quote = previous?.replyTo;
      // A late page or reaction receipt may include a stale quote even if
      // the reply itself is current.
      messages.set(message.id, quote && message.replyTo?.id === quote.id && !message.replyTo.unavailable
        && (quote.unavailable || (quote.version ?? 1) > (message.replyTo.version ?? 1))
        ? { ...message, replyTo: quote } : message);
    }
  });
  return [...messages.values()].map(message => {
    const reply = message.replyTo && !message.replyTo.unavailable
      && (messages.get(message.replyTo.id) || originals.get(message.replyTo.id));
    return reply && (reply.version || 1) >= (message.replyTo?.version || 1)
      ? { ...message, replyTo: { id: reply.id, sequence: reply.sequence, sender: reply.sender, body: reply.body, deletedAt: reply.deletedAt, version: reply.version, kind: reply.kind, sticker: reply.sticker } }
      : message;
  }).sort((a, b) => a.sequence - b.sequence);
};
const visibleMessages = (messages: ChatMessage[], clearedThrough: number, removedIds: string[]) => {
  const removed = new Set(removedIds);
  return messages.filter(message => message.sequence > clearedThrough && !removed.has(message.id)).map(message => {
    const reply = message.replyTo;
    return reply && (removed.has(reply.id) || (reply.sequence != null && reply.sequence <= clearedThrough))
      ? { ...message, replyTo: { id: reply.id, unavailable: true } } : message;
  });
};
interface MessageReceipt { message: ChatMessage | null; messageId?: string; conversation?: Conversation; duplicate?: boolean }
export const isChatMuted = (conversation: Pick<Conversation, 'mutedUntil'> | undefined, now = Date.now()) =>
  conversation?.mutedUntil === 'forever' || !!conversation?.mutedUntil && Date.parse(conversation.mutedUntil) > now;
const compareConversations = (a: Conversation, b: Conversation) => (b.pinnedAt || '').localeCompare(a.pinnedAt || '')
  || (b.updatedAt || '').localeCompare(a.updatedAt || '') || (b.id || '').localeCompare(a.id || '');
const inInboxView = (conversation: Conversation, view: ChatState['inboxView']) => !conversation.inboxHidden
  && !!conversation.archived === (view === 'archived') && (view !== 'unread' || conversation.unreadCount > 0 || conversation.unreadReminder);

export const useChatStore = create<ChatState>((set, get) => {
  const persistDraft = (peer: string) => {
    const state = get();
    if (!state.ownerId) return;
    set({ draftStorageFailed: !saveChatDraft(state.ownerId, peer, { body: state.drafts[peer] || '',
      replyToId: state.draftReplies[peer], updatedAt: Date.now(), draftEpoch: state.memberStates[peer]?.draftEpoch ?? 0 }) });
  };
  const saveOutbox = (outbox: PendingMessage[]) => {
    set({ outbox });
    const owner = get().ownerId;
    if (!owner) return;
    try {
      if (outbox.length) sessionStorage.setItem(outboxKey(owner), JSON.stringify(outbox));
      else sessionStorage.removeItem(outboxKey(owner));
      set({ storageFailed: false });
    } catch { set({ storageFailed: true }); }
  };
  const reconcile = (messages: ChatMessage[]) => {
    const sent = new Set(messages.filter(message => message.sender.userId === get().ownerId).map(message => message.requestId));
    if (get().outbox.some(message => sent.has(message.requestId))) saveOutbox(get().outbox.filter(message => !sent.has(message.requestId)));
  };
  const conversationWithRead = (conversation: Conversation) => {
    const current = get().conversation;
    if (!current || current.peerId !== conversation.peerId) return conversation;
    const older = (conversation.lastRevision ?? conversation.lastSequence) < (current.lastRevision ?? current.lastSequence);
    return { ...conversation, ...(older ? { lastSequence: current.lastSequence, lastRevision: current.lastRevision,
      lastMessage: current.lastMessage, updatedAt: current.updatedAt, permission: current.permission } : {}),
      unreadCount: older || conversation.readSequence < current.readSequence ? current.unreadCount : conversation.unreadCount,
      readSequence: Math.max(conversation.readSequence, current.readSequence) };
  };
  const applyMemberState = (source: MemberState) => {
    const state = get(), previous = state.memberStates[source.peerId];
    // Callers may pass a complete conversation. Only account preferences belong
    // in this patch; shared message metadata reconciles independently below.
    const incoming: MemberState = { peerId: source.peerId };
    for (const key of ['stateVersion', 'clearedThrough', 'draftEpoch', 'inboxHidden', 'archived', 'pinnedAt', 'muted', 'mutedUntil', 'unreadReminder'] as const)
      if (source[key] !== undefined) Object.assign(incoming, { [key]: source[key] });
    if ((incoming.stateVersion ?? 0) < (previous?.stateVersion ?? 0)) return false;
    const deletedDraft = (incoming.draftEpoch ?? 0) > (previous?.draftEpoch ?? 0);
    const cleared = (incoming.clearedThrough ?? 0) > (previous?.clearedThrough ?? 0);
    const drafts = { ...state.drafts };
    const draftReplies = { ...state.draftReplies };
    const readingAnchors = { ...state.readingAnchors };
    if (cleared || deletedDraft) delete readingAnchors[incoming.peerId];
    if (deletedDraft) { delete drafts[incoming.peerId]; delete draftReplies[incoming.peerId]; }
    set({ memberStates: { ...state.memberStates, [incoming.peerId]: { ...previous, ...incoming } }, drafts, draftReplies, readingAnchors,
      conversations: state.conversations.map(conversation => {
        if (conversation.peerId !== incoming.peerId) return conversation;
        const merged = { ...conversation, ...incoming };
        return merged.lastMessage && merged.lastMessage.sequence <= (merged.clearedThrough ?? 0) ? { ...merged, lastMessage: null } : merged;
      }).filter(conversation => inInboxView(conversation, state.inboxView)),
      ...(state.peerId === incoming.peerId ? {
        ...(state.conversation ? { conversation: { ...state.conversation, ...incoming } } : {}),
        messages: visibleMessages(state.messages, incoming.clearedThrough ?? 0, state.removedMessageIds),
        ...(cleared ? { historyRange: { start: Math.max(state.historyRange.start, (incoming.clearedThrough ?? 0) + 1), end: Math.max(state.historyRange.end, incoming.clearedThrough ?? 0) },
          readBase: Math.max(state.readBase, incoming.clearedThrough ?? 0), firstUnreadSequence: null } : {}),
        ...(state.replyTarget && state.replyTarget.sequence <= (incoming.clearedThrough ?? 0) ? { replyTarget: null, replyUnavailable: true } : {}),
        ...(state.nextBefore != null && state.nextBefore <= (incoming.clearedThrough ?? 0) ? { nextBefore: null } : {}),
        ...(deletedDraft ? { replyId: null, replyTarget: null, replyUnavailable: false, replyLoading: false, mutation: null, reaction: null } : {}),
      } : {}) });
    if (deletedDraft) { persistDraft(incoming.peerId); saveOutbox(get().outbox.filter(message => message.peerId !== incoming.peerId)); }
    return true;
  };
  const applyMessages = (conversation: Conversation, incoming: ChatMessage[], removedIds: string[] = [], changes: ChatMessage[] = []) => {
    if (!applyMemberState(conversation)) return false;
    const removedMessageIds = [...new Set([...get().removedMessageIds, ...removedIds])];
    const messages = visibleMessages(mergeMessages(get().messages, incoming, changes), conversation.clearedThrough ?? 0, removedMessageIds);
    const replyTarget = get().replyTarget;
    const target = replyTarget && (messages.find(message => message.id === replyTarget.id)
      || changes.find(message => message.id === replyTarget.id && (message.version ?? 1) >= (replyTarget.version ?? 1)) || replyTarget);
    set({ conversation: conversationWithRead(conversation), messages, removedMessageIds,
      ...(target && (removedMessageIds.includes(target.id) || target.deletedAt)
        ? { replyTarget: null, replyUnavailable: true } : { replyTarget: target }) });
    reconcile(incoming);
    return true;
  };
  const loadHistory = async (direction: 'before' | 'after') => {
    const state = get(), epoch = viewEpoch;
    const cursorKey = direction === 'before' ? 'nextBefore' : 'nextAfter';
    const cursor = state[cursorKey];
    if (!state.peerId || state.loading || state.loadingMore || cursor == null) return;
    set({ loadingMore: true, moreError: false });
    try {
      // Sync can consume an edit or deletion outside the loaded interval while
      // this page is travelling. Never extend the interval using that older
      // snapshot. Retry the same cursor once, then leave it for manual retry.
      for (let attempt = 0; attempt < 2; attempt++) {
        const page = await nakama.rpc<ChatPage>('get_direct_chat', { peerId: state.peerId, [direction]: cursor, limit: 30 });
        const current = get();
        if (epoch !== viewEpoch || current[cursorKey] !== cursor) return;
        if (current.syncedRevision != null && (page.conversation.lastRevision ?? -1) < current.syncedRevision) continue;
        if (!applyMessages(page.conversation, page.messages, page.removedIds)) continue;
        const range = get().historyRange;
        if (direction === 'before') set({ nextBefore: page.nextBefore,
          historyRange: { ...range, start: page.nextBefore ?? (page.conversation.clearedThrough ?? 0) + 1 } });
        else set({ nextAfter: page.nextAfter,
          historyRange: { ...range, end: page.nextAfter ?? page.conversation.lastSequence } });
        return;
      }
      set({ moreError: true });
    } catch { if (epoch === viewEpoch) set({ moreError: true }); }
    finally { if (epoch === viewEpoch) set({ loadingMore: false }); }
  };
  return {
    ownerId: null, conversations: [], unreadCount: 0, nextCursor: null, inboxLoading: false, inboxLoadingMore: false,
    inboxLoaded: false, inboxError: null, inboxQuery: '', ...emptyView, drafts: {}, outbox: [], storageFailed: false, memberStates: {}, management: null,
    inboxView: 'all', archivedCount: 0, archivedAttention: 0, preference: null, muteTarget: null, readingAnchors: {},
    draftReplies: {}, draftStorageFailed: false,
    setOwner: (ownerId, preserveOutbox = false) => {
      if (ownerId === get().ownerId) return;
      const previous = get().ownerId;
      accountEpoch++; viewEpoch++; inboxEpoch++; inboxDirty = false; syncDirty = false;
      let outbox: PendingMessage[] = [];
      const local = ownerId ? loadChatDrafts(ownerId) : { drafts: {}, failed: false };
      if (previous && !preserveOutbox) { clearChatDrafts(previous); clearChatExpressionPreferences(previous); }
      try {
        if (previous && !preserveOutbox) sessionStorage.removeItem(outboxKey(previous));
        const saved = ownerId ? JSON.parse(sessionStorage.getItem(outboxKey(ownerId)) || '[]') : [];
        if (Array.isArray(saved)) outbox = saved.filter(item => item && typeof item.peerId === 'string' && typeof item.requestId === 'string'
          && typeof item.body === 'string' && item.body.length <= 2000 && Date.parse(item.createdAt) > Date.now() - 86400000
          && (item.replyToId == null || typeof item.replyToId === 'string')
          && (item.kind === 'sticker' ? item.body === '' && !!findChatSticker(item.stickerId, item.stickerVersion) : (item.kind == null || item.kind === 'text') && !!item.body.trim()))
          .slice(0, 20).map(item => ({ peerId: item.peerId, requestId: item.requestId, body: item.body, createdAt: item.createdAt,
            ...(item.replyToId ? { replyToId: item.replyToId } : {}), ...(item.kind === 'sticker' ? { kind: 'sticker', stickerId: item.stickerId, stickerVersion: item.stickerVersion } : {}),
            status: 'failed', error: 'connection' }));
      } catch { /* A blocked browser storage still permits messages in this session. */ }
      set({ ownerId, conversations: [], unreadCount: 0, nextCursor: null, inboxLoading: false, inboxLoadingMore: false,
        inboxLoaded: false, inboxError: null, inboxQuery: '', ...emptyView,
        drafts: Object.fromEntries(Object.entries(local.drafts).map(([peer, draft]) => [peer, draft.body])),
        draftReplies: Object.fromEntries(Object.entries(local.drafts).filter(([, draft]) => draft.replyToId).map(([peer, draft]) => [peer, draft.replyToId!])),
        draftStorageFailed: local.failed, outbox, storageFailed: false,
        memberStates: Object.fromEntries(Object.entries(local.drafts).map(([peer, draft]) => [peer, { peerId: peer, draftEpoch: draft.draftEpoch }])), management: null,
        inboxView: 'all', archivedCount: 0, archivedAttention: 0, preference: null, muteTarget: null, readingAnchors: {} });
    },
    refreshInbox: async (append = false) => {
      const state = get(), epoch = inboxEpoch;
      if (!state.ownerId) return;
      if (state.inboxLoading || state.inboxLoadingMore) { if (!append) inboxDirty = true; return; }
      if (append && !state.nextCursor) return;
      set(append ? { inboxLoadingMore: true, inboxError: null } : { inboxLoading: true, inboxError: null });
      try {
        const desired = Math.max(30, state.conversations.length), conversations = new Map<string, Conversation>(append ? state.conversations.map(conversation => [conversation.peerId, conversation]) : []);
        let cursor = append ? state.nextCursor : null, page: InboxPage;
        const statePeers = [...new Set([...Object.keys(state.drafts), ...state.outbox.map(message => message.peerId), ...(state.peerId ? [state.peerId] : [])])].slice(0, 100);
        do {
          page = await nakama.rpc<InboxPage>('list_direct_chats', { limit: 30, query: state.inboxQuery, view: state.inboxView, statePeers, ...(cursor ? { cursor } : {}) });
          if (epoch !== inboxEpoch) return;
          page.states?.forEach(applyMemberState);
          for (const conversation of page.conversations) {
            if (!applyMemberState(conversation)) { inboxDirty = true; return; }
            conversations.set(conversation.peerId, conversationWithRead(conversation));
          }
          if (page.nextCursor && page.nextCursor === cursor) throw new Error('Invalid inbox cursor');
          cursor = page.nextCursor;
        } while (!append && cursor && conversations.size < desired);
        if ([...conversations.values()].some(conversation => (conversation.stateVersion ?? 0) < (get().memberStates[conversation.peerId]?.stateVersion ?? 0))) { inboxDirty = true; return; }
        set({ conversations: [...conversations.values()].filter(conversation => inInboxView(conversation, state.inboxView)).sort(compareConversations), unreadCount: page.unreadCount, nextCursor: page.nextCursor, inboxLoaded: true,
          archivedCount: page.archivedCount ?? 0, archivedAttention: page.archivedAttention ?? 0,
          clockOffset: page.serverTime ? Date.parse(page.serverTime) - Date.now() : get().clockOffset });
      } catch (error) {
        if (epoch === inboxEpoch) {
          if (String((error as Error).message).includes('Chat list changed')) { inboxDirty = true; set({ nextCursor: null }); }
          else set({ inboxError: append ? 'more' : 'initial' });
        }
      }
      finally {
        if (epoch === inboxEpoch) {
          set({ inboxLoading: false, inboxLoadingMore: false });
          if (inboxDirty) { inboxDirty = false; void get().refreshInbox(); }
        }
      }
    },
    open: async peerId => {
      if (!get().ownerId) return;
      const epoch = ++viewEpoch;
      syncDirty = false;
      set({ ...emptyView, peerId, loading: true });
      try {
        const anchor = get().readingAnchors[peerId];
        const page = await nakama.rpc<ContextPage>('get_direct_chat_context', { peerId, entry: true, ...(anchor ? { anchorId: anchor.id } : {}) });
        if (epoch !== viewEpoch) return;
        if (page.conversation.peerId !== peerId) throw new Error('Unexpected conversation');
        if (!applyMessages(page.conversation, page.messages, page.removedIds)) { syncDirty = true; return; }
        set({ nextBefore: page.nextBefore, nextAfter: page.nextAfter,
          historyRange: page.range || { start: page.nextBefore ?? (page.conversation.clearedThrough ?? 0) + 1, end: page.nextAfter ?? page.conversation.lastSequence },
          readBase: page.readBase ?? page.conversation.readSequence, firstUnreadSequence: page.firstUnreadSequence ?? null,
          entryLastSequence: page.conversation.lastSequence,
          scrollTarget: { id: page.targetId ?? null, offset: anchor && page.targetId === anchor.id && !page.firstUnreadSequence ? anchor.offset : 12, serial: epoch,
            latest: !page.firstUnreadSequence && page.targetId !== anchor?.id },
          syncedThrough: page.conversation.lastSequence, syncedRevision: page.conversation.lastRevision ?? null,
          clockOffset: page.serverTime ? Date.parse(page.serverTime) - Date.now() : 0 });
        if (page.conversation.unreadReminder) await get().setPreference(page.conversation, 'reminder', false);
        if (epoch === viewEpoch && get().draftReplies[peerId]) {
          set({ replyId: get().draftReplies[peerId] }); await get().resolveReply();
        }
      } catch (error) { if (epoch === viewEpoch) set({ error: errorKey(error) }); }
      finally {
        if (epoch === viewEpoch) {
          set({ loading: false });
          if (syncDirty) { syncDirty = false; void get().sync(); }
        }
      }
    },
    close: () => { viewEpoch++; syncDirty = false; set(emptyView); },
    rememberAnchor: anchor => {
      const state = get();
      if (!state.peerId || anchor.sequence <= (state.conversation?.clearedThrough ?? 0)) return;
      const previous = state.readingAnchors[state.peerId];
      if (previous?.id === anchor.id && previous.sequence === anchor.sequence && previous.offset === anchor.offset) return;
      const entries = Object.entries(state.readingAnchors).filter(([peer]) => peer !== state.peerId).slice(-49);
      set({ readingAnchors: { ...Object.fromEntries(entries), [state.peerId]: anchor } });
    },
    navigate: async target => {
      const state = get();
      if (!state.peerId || state.loading || state.mutation?.saving || state.management?.saving || state.reaction?.saving) return false;
      const epoch = ++viewEpoch;
      syncDirty = false;
      set({ loading: true, loadingMore: false, syncing: false, readPending: false, navigationError: null, reaction: null });
      try {
        const page = await nakama.rpc<ContextPage>('get_direct_chat_context', { peerId: state.peerId,
          ...(target === 'latest' ? { latest: true } : { messageId: target.id }) });
        if (epoch !== viewEpoch) return false;
        if (!applyMemberState(page.conversation)) { syncDirty = true; return false; }
        if (page.available === false) {
          applyMessages(page.conversation, [], target === 'latest' ? [] : [target.id]);
          set({ navigationError: 'messageUnavailable' }); syncDirty = true; return false;
        }
        set({ messages: [], removedMessageIds: [] });
        applyMessages(page.conversation, page.messages, page.removedIds);
        set({ nextBefore: page.nextBefore, nextAfter: page.nextAfter,
          historyRange: page.range!, readBase: page.readBase ?? page.conversation.readSequence,
          syncedThrough: page.conversation.lastSequence, syncedRevision: page.conversation.lastRevision ?? null,
          clockOffset: page.serverTime ? Date.parse(page.serverTime) - Date.now() : get().clockOffset,
          entryLastSequence: target === 'latest' ? page.conversation.lastSequence : state.entryLastSequence,
          scrollTarget: { id: page.targetId ?? null, offset: target !== 'latest' && 'offset' in target ? target.offset : 12, serial: epoch, latest: target === 'latest', highlight: target !== 'latest' && !('offset' in target) } });
        return true;
      } catch (error) { if (epoch === viewEpoch) set({ navigationError: errorKey(error) }); return false; }
      finally { if (epoch === viewEpoch) { set({ loading: false }); if (syncDirty) { syncDirty = false; void get().sync(); } } }
    },
    loadOlder: () => loadHistory('before'),
    loadNewer: () => loadHistory('after'),
    sync: async () => {
      const state = get(), epoch = viewEpoch;
      if (!state.peerId) return;
      if (state.loading || state.syncing) { syncDirty = true; return; }
      if (!state.conversation) { await get().open(state.peerId); return; }
      set({ syncing: true, syncError: false });
      try {
        const changes = state.syncedRevision != null;
        let after = state.syncedRevision ?? state.syncedThrough;
        for (;;) {
          const page = await nakama.rpc<ChatPage>('get_direct_chat', { peerId: state.peerId, ...(changes ? { changesAfter: after } : { after }), limit: 50 });
          if (epoch !== viewEpoch) return;
          const next = changes ? page.nextChange : page.nextAfter;
          const range = get().historyRange;
          const atTail = get().nextAfter == null;
          const incoming = page.messages.filter(message => message.sequence >= range.start && (atTail || message.sequence <= range.end));
          if (!applyMessages(page.conversation, incoming, page.removedIds, page.messages)) { syncDirty = true; break; }
          set({
            ...(atTail ? { historyRange: { ...get().historyRange, end: changes && next != null ? range.end : page.nextAfter ?? page.conversation.lastSequence } } : {}),
            syncedThrough: changes && next != null ? get().syncedThrough : page.nextAfter ?? page.conversation.lastSequence,
            syncedRevision: changes ? next ?? page.conversation.lastRevision ?? null : null,
            clockOffset: page.serverTime ? Date.parse(page.serverTime) - Date.now() : get().clockOffset, readError: false });
          if (next == null) break;
          if (next <= after) throw new Error('Invalid catch-up cursor');
          after = next;
        }
      } catch { if (epoch === viewEpoch) set({ syncError: true }); }
      finally {
        if (epoch === viewEpoch) {
          set({ syncing: false });
          if (syncDirty) { syncDirty = false; void get().sync(); }
        }
      }
    },
    setDraft: body => { if (get().peerId && body.length <= 2000) { set({ drafts: { ...get().drafts, [get().peerId!]: body } }); persistDraft(get().peerId!); } },
    discardDraft: () => {
      const state = get(); if (!state.peerId) return;
      const drafts = { ...state.drafts }, draftReplies = { ...state.draftReplies }; delete drafts[state.peerId]; delete draftReplies[state.peerId];
      set({ drafts, draftReplies, replyId: null, replyTarget: null, replyUnavailable: false, replyLoading: false }); persistDraft(state.peerId);
    },
    send: async () => {
      const state = get(), peerId = state.peerId, body = peerId ? (state.drafts[peerId] || '').trim() : '';
      if (!state.ownerId || !peerId || !body || state.conversation?.permission !== 'allowed'
        || state.replyUnavailable || state.replyLoading || state.outbox.length >= 20 || state.outbox.some(message => message.peerId === peerId && message.status === 'sending')) return;
      const requestId = crypto.randomUUID();
      if (state.replyId && state.messages.find(message => message.id === state.replyId)?.deletedAt) return;
      saveOutbox([...state.outbox, { peerId, requestId, body, createdAt: new Date().toISOString(), status: 'failed', error: null,
        ...(state.replyId ? { replyToId: state.replyId } : {}) }]);
      get().discardDraft();
      await get().retry(requestId);
    },
    sendSticker: async (id, version) => {
      const state = get(), peerId = state.peerId, sticker = findChatSticker(id, version);
      if (!sticker || !state.ownerId || !peerId || state.conversation?.permission !== 'allowed' || state.loading || state.management?.saving
        || state.replyUnavailable || state.replyLoading || state.outbox.length >= 20 || state.outbox.some(message => message.peerId === peerId && message.status === 'sending')) return false;
      const requestId = crypto.randomUUID();
      saveOutbox([...state.outbox, { peerId, requestId, body: '', kind: 'sticker', stickerId: id, stickerVersion: version,
        createdAt: new Date().toISOString(), status: 'failed', error: null, ...(state.replyId ? { replyToId: state.replyId } : {}) }]);
      get().setReply(null);
      await get().retry(requestId);
      return true;
    },
    retry: async requestId => {
      const pending = get().outbox.find(message => message.requestId === requestId), epoch = accountEpoch;
      if (!get().ownerId || !pending || pending.status === 'sending') return;
      saveOutbox(get().outbox.map(message => message.requestId === requestId ? { ...message, status: 'sending', error: null } : message));
      try {
        const result = await nakama.rpc<MessageReceipt>('send_direct_message',
          { peerId: pending.peerId, requestId, body: pending.body, ...(pending.replyToId ? { replyToId: pending.replyToId } : {}),
            ...(pending.kind === 'sticker' ? { kind: 'sticker', stickerId: pending.stickerId, stickerVersion: pending.stickerVersion } : {}) });
        if (epoch !== accountEpoch) return;
        saveOutbox(get().outbox.filter(message => message.requestId !== requestId));
        const sticker = findChatSticker(pending.stickerId, pending.stickerVersion);
        if (sticker && result.message) {
          const key = stickerKey(sticker), saved = loadChatExpressionPreferences(get().ownerId!);
          saveChatExpressionPreferences(get().ownerId!, { recentStickers: [key, ...saved.value.recentStickers.filter(value => value !== key)].slice(0, 30) });
        }
        if (get().peerId === pending.peerId) {
          if (result.conversation) applyMessages(result.conversation, result.message ? [result.message] : [], !result.message && result.messageId ? [result.messageId] : []);
          else if (result.message) set({ messages: mergeMessages(get().messages, [result.message]) });
          if (get().nextAfter != null) await get().navigate('latest');
          void get().sync();
        }
        void get().refreshInbox();
      } catch (error) {
        if (epoch !== accountEpoch) return;
        saveOutbox(get().outbox.map(message => message.requestId === requestId ? { ...message, status: 'failed', error: errorKey(error) } : message));
        if (['unavailable', 'friendsRequired'].includes(errorKey(error)) && get().peerId === pending.peerId) void get().sync();
      }
    },
    dismissRetry: requestId => saveOutbox(get().outbox.filter(message => message.requestId !== requestId || message.status === 'sending')),
    setReply: replyId => {
      const state = get(), draftReplies = { ...state.draftReplies };
      if (!state.peerId) return;
      if (replyId) draftReplies[state.peerId] = replyId; else delete draftReplies[state.peerId];
      const target = state.messages.find(message => message.id === replyId) || null;
      set({ replyId, draftReplies, replyTarget: target?.deletedAt ? null : target, replyUnavailable: !!replyId && (!target || !!target.deletedAt), replyLoading: false });
      persistDraft(state.peerId);
    },
    resolveReply: async () => {
      const state = get(), epoch = viewEpoch, replyId = state.replyId;
      if (!state.peerId || !replyId) return;
      set({ replyLoading: true, replyTarget: null, replyUnavailable: false });
      try {
        const page = await nakama.rpc<ContextPage>('get_direct_chat_context', { peerId: state.peerId, messageId: replyId });
        if (epoch !== viewEpoch || get().replyId !== replyId) return;
        if (!applyMemberState(page.conversation)) { set({ replyUnavailable: true }); return; }
        if (get().replyId !== replyId) return;
        const target = page.available !== false ? page.messages.find(message => message.id === replyId && !message.deletedAt) : null;
        set({ replyTarget: target || null, replyUnavailable: !target });
      } catch { if (epoch === viewEpoch && get().replyId === replyId) set({ replyUnavailable: true }); }
      finally { if (epoch === viewEpoch && get().replyId === replyId) set({ replyLoading: false }); }
    },
    clearMutation: () => { if (!get().mutation?.saving) set({ mutation: null }); },
    dismissReaction: () => { if (!get().reaction?.saving) set({ reaction: null }); },
    changeReaction: async (messageId, emoji) => {
      const state = get(), message = state.messages.find(message => message.id === messageId);
      if (!state.ownerId || !state.peerId || state.reaction || !message || message.deletedAt) return false;
      if (state.conversation?.permission !== 'allowed' && (emoji !== null || !message.reactions?.some(reaction => reaction.userId === state.ownerId))) return false;
      set({ reaction: { peerId: state.peerId, messageId, requestId: crypto.randomUUID(), version: message.myReactionVersion ?? 0, emoji, saving: false, error: null } });
      return get().retryReaction();
    },
    retryReaction: async () => {
      const state = get(), reaction = state.reaction, epoch = viewEpoch, ownerEpoch = accountEpoch;
      if (!state.ownerId || !reaction || reaction.saving) return false;
      set({ reaction: { ...reaction, saving: true, error: null } });
      try {
        const { peerId, messageId, requestId, version, emoji } = reaction;
        const result = await nakama.rpc<MessageReceipt>('set_direct_message_reaction', { peerId, messageId, requestId, version, emoji });
        if (epoch !== viewEpoch || ownerEpoch !== accountEpoch || get().reaction?.requestId !== requestId) return false;
        if (result.conversation) applyMessages(result.conversation, result.message ? [result.message] : [], result.message ? [] : [messageId]);
        else if (result.message) set({ messages: mergeMessages(get().messages, [result.message]) });
        set({ reaction: null }); void get().sync(); return true;
      } catch (error) {
        if (epoch === viewEpoch && ownerEpoch === accountEpoch && get().reaction?.requestId === reaction.requestId) {
          set({ reaction: { ...reaction, saving: false, error: errorKey(error) } }); void get().sync();
        }
        return false;
      }
    },
    changeMessage: async (message, action, body = '') => {
      const state = get(), epoch = viewEpoch, ownerEpoch = accountEpoch;
      if (!state.ownerId || !state.peerId || state.mutation?.saving || message.sender.userId !== state.ownerId || action === 'edit' && message.kind === 'sticker') return false;
      body = body.trim();
      const old = state.mutation;
      const mutation: MessageMutation = old && old.messageId === message.id && old.action === action && old.body === body && old.version === (message.version || 1)
        ? { ...old, saving: true, error: null }
        : { peerId: state.peerId, messageId: message.id, requestId: crypto.randomUUID(), version: message.version || 1, action, body, saving: true, error: null };
      set({ mutation });
      try {
        const { peerId, messageId, requestId, version, action, body } = mutation;
        const result = await nakama.rpc<MessageReceipt>('mutate_direct_message', { peerId, messageId, requestId, version, action, body });
        if (epoch !== viewEpoch || ownerEpoch !== accountEpoch) return false;
        if (result.conversation) applyMessages(result.conversation, result.message ? [result.message] : [], !result.message ? [messageId] : []);
        else if (result.message) set({ messages: mergeMessages(get().messages, [result.message]) });
        set({ mutation: null });
        void get().sync(); void get().refreshInbox(); return true;
      } catch (error) {
        if (epoch === viewEpoch && ownerEpoch === accountEpoch) {
          set({ mutation: { ...mutation, saving: false, error: errorKey(error) } }); void get().sync();
        }
        return false;
      }
    },
    prepareManagement: (conversation, action, messageId) => {
      if (!get().ownerId || !conversation.id || get().management?.saving) return;
      set({ management: { peerId: conversation.peerId, requestId: crypto.randomUUID(), version: conversation.stateVersion ?? 0,
        action, name: conversation.peer.displayName, saving: false, error: null,
        ...(action === 'clear' || action === 'delete' ? { through: conversation.lastSequence } : {}),
        ...(messageId ? { messageId } : {}) } });
    },
    setPreference: async (conversation, action, value = null) => {
      const state = get();
      if (!state.ownerId || !conversation.id || state.preference?.saving) return false;
      const previous = state.preference;
      if (previous?.error === 'connection' && previous.peerId === conversation.peerId && previous.action === action && previous.value === value) return get().retryPreference();
      set({ preference: { peerId: conversation.peerId, requestId: crypto.randomUUID(), action, value,
        version: state.memberStates[conversation.peerId]?.stateVersion ?? conversation.stateVersion ?? 0, saving: false, error: null,
        ...(action === 'read' ? { through: conversation.lastSequence } : {}) } });
      return get().retryPreference();
    },
    retryPreference: async () => {
      const preference = get().preference, epoch = accountEpoch;
      if (!get().ownerId || !preference || preference.saving || preference.error === 'chatChanged') return false;
      set({ preference: { ...preference, saving: true, error: null } });
      try {
        const { peerId, requestId, version, action, value, through } = preference;
        const result = await nakama.rpc<{ conversation: Conversation }>('manage_direct_chat', { peerId, requestId, version, action, value, through });
        if (epoch !== accountEpoch) return false;
        const current = get();
        const accepted = current.peerId === peerId ? applyMessages(result.conversation, []) : applyMemberState(result.conversation);
        set({ preference: null, ...(accepted ? { conversations: current.conversations.map(conversation => conversation.peerId === peerId ? result.conversation : conversation)
          .filter(conversation => inInboxView(conversation, current.inboxView)).sort(compareConversations) } : {}) });
        void get().refreshInbox(); return true;
      } catch (error) {
        if (epoch === accountEpoch) { set({ preference: { ...preference, saving: false, error: errorKey(error) } }); void get().sync(); void get().refreshInbox(); }
        return false;
      }
    },
    dismissPreference: () => { if (!get().preference?.saving) set({ preference: null }); },
    setMuteTarget: muteTarget => set({ muteTarget }),
    setInboxView: async inboxView => {
      if (inboxView === get().inboxView) return;
      inboxEpoch++; inboxDirty = false;
      set({ inboxView, conversations: [], nextCursor: null, inboxLoaded: false, inboxLoading: false, inboxLoadingMore: false, inboxError: null });
      await get().refreshInbox();
    },
    cancelManagement: () => { if (!get().management?.saving) set({ management: null }); },
    confirmManagement: async () => {
      const action = get().management, epoch = accountEpoch;
      if (!get().ownerId || !action || action.saving || action.error === 'chatChanged') return false;
      set({ management: { ...action, saving: true, error: null } });
      try {
        const { peerId, requestId, version, through, messageId } = action;
        const result = await nakama.rpc<{ conversation: Conversation }>('manage_direct_chat', { peerId, requestId, version, through, messageId, action: action.action });
        if (epoch !== accountEpoch) return false;
        const accepted = get().peerId === peerId ? applyMessages(result.conversation, [], messageId ? [messageId] : []) : applyMemberState(result.conversation);
        set({ management: null, ...(accepted ? { conversations: get().conversations.filter(conversation => conversation.peerId !== peerId || !result.conversation.inboxHidden) } : {}) });
        void get().sync(); void get().refreshInbox(); return true;
      } catch (error) {
        if (epoch === accountEpoch) { set({ management: { ...action, saving: false, error: errorKey(error) } }); void get().sync(); void get().refreshInbox(); }
        return false;
      }
    },
    setInboxQuery: async inboxQuery => {
      inboxQuery = inboxQuery.trim().slice(0, 80);
      if (inboxQuery === get().inboxQuery) return;
      inboxEpoch++; inboxDirty = false;
      set({ inboxQuery, conversations: [], nextCursor: null, inboxLoaded: false, inboxLoading: false, inboxLoadingMore: false, inboxError: null });
      await get().refreshInbox();
    },
    markRead: async (sequence, firstVisible) => {
      const state = get(), epoch = viewEpoch;
      const base = Math.max(state.conversation?.readSequence ?? 0, state.readBase);
      if (state.historyRange.start > base + 1 || state.loading) return;
      if (firstVisible != null && state.messages.some(message => message.sequence > base && message.sequence < firstVisible
        && message.sender.userId !== state.ownerId && !message.deletedAt)) return;
      sequence = Math.min(sequence, state.historyRange.end, state.syncedThrough);
      if (!state.conversation?.id || !state.peerId || state.readPending || sequence <= state.conversation.readSequence) return;
      set({ readPending: true, readError: false });
      try {
        const result = await nakama.rpc<{ sequence: number }>('read_direct_chat', { peerId: state.peerId, sequence });
        if (epoch !== viewEpoch) return;
        set({ conversation: get().conversation ? { ...get().conversation!, readSequence: Math.max(result.sequence, get().conversation!.readSequence) } : null });
        void get().refreshInbox();
      } catch { if (epoch === viewEpoch) set({ readError: true }); }
      finally { if (epoch === viewEpoch) set({ readPending: false }); }
    },
  };
});
