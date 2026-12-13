// Local browser fixture: no authentication or API writes.
import React, { StrictMode } from 'react';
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
import { ConversationScreen } from '../src/components/chat/ConversationScreen';
import { useChatStore, type ChatMessage, type Conversation } from '../src/stores/chatStore';
import nakama from '../src/shared/lib/nakama';
import { bundledStickers } from '../src/lib/chat-stickers';
import { useViewportMetrics } from '../src/hooks/useViewportMetrics';

const peerId = '22222222-2222-2222-2222-222222222222';
const ownerId = '11111111-1111-1111-1111-111111111111';
const presentation = location.search.includes('presentation');
const sentMessages = new Map<number, ChatMessage>();
let releaseReaction: (() => void) | null = null;
const reactionsByMessage = new Map([[60, [{ userId: peerId, displayName: 'Learning friend', emoji: '👍', version: 1 }]]]);
const fixture = { allowOlder: false, allowRead: !location.search.includes('failRead'), latest: 60,
  ownSequences: [] as number[],
  read: location.search.includes('gap') ? 30 : location.search.includes('failRead') ? 59 : 60,
  sends: 0, releaseReaction: () => releaseReaction?.(), sync: () => useChatStore.getState().sync() };
Object.assign(window, { chatFixture: fixture });
const message = (sequence: number): ChatMessage => sentMessages.get(sequence) || ({ id: 'message-' + sequence, requestId: 'request-' + sequence, conversationId: 'conversation', sequence,
  sender: fixture.ownSequences.includes(sequence) ? { userId: ownerId, username: 'learner', displayName: 'Learner' }
    : { userId: peerId, username: 'friend', displayName: 'Learning friend' }, body: 'Original message ' + sequence,
  createdAt: '2026-09-08T12:00:00.000000Z',
  ...(presentation ? { reactions: reactionsByMessage.get(sequence) || [] } : {}),
  ...(presentation && sequence === 58 ? { body: '👨‍👩‍👧‍👦' } : {}),
  ...(presentation && sequence === 59 ? { kind: 'sticker', body: '', sticker: bundledStickers[0] } : {}),
  ...(presentation && sequence === 60 ? { body: 'A useful thought worth sharing with a friend.',
    replyTo: { id: 'message-57', sender: { userId: peerId, username: 'friend', displayName: 'Learning friend' }, body: 'Let’s keep learning together.' } } : {}),
});
nakama.getConnectionState = () => 'connected';
const fixtureRpc = async (id: string, payload: { query?: string; before?: number; after?: number; sequence?: number; requestId?: string; stickerId?: string; stickerVersion?: number; emoji?: string | null; messageId?: string }) => {
  if (id === 'get_direct_chat_stickers') return { stickers: bundledStickers };
  if (id === 'send_direct_message' && presentation) {
    fixture.sends++;
    const sequence = ++fixture.latest;
    const sent: ChatMessage = { ...message(sequence), requestId: payload.requestId!, sender: { userId: ownerId, username: 'learner', displayName: 'Learner' },
      kind: 'sticker', body: '', sticker: bundledStickers.find(sticker => sticker.id === payload.stickerId && sticker.version === payload.stickerVersion) };
    sentMessages.set(sequence, sent);
    return { message: sent };
  }
  if (id === 'set_direct_message_reaction' && presentation) {
    await new Promise<void>(resolve => { releaseReaction = resolve; }); releaseReaction = null;
    const sequence = Number(payload.messageId?.split('-').at(-1));
    const reactions = (reactionsByMessage.get(sequence) || []).filter(reaction => reaction.userId !== ownerId);
    if (payload.emoji) reactions.push({ userId: ownerId, displayName: 'Learner', emoji: payload.emoji, version: 2 });
    reactionsByMessage.set(sequence, reactions);
    return { message: { ...message(sequence), changeRevision: 2, myReactionVersion: 2 } };
  }
  if (id === 'list_direct_chats') return { conversations: [], unreadCount: fixture.latest - fixture.read, nextCursor: null };
  if (id === 'read_direct_chat') {
    if (!fixture.allowRead) throw new Error('Offline');
    fixture.read = Math.max(fixture.read, payload.sequence!); return { sequence: fixture.read };
  }
  if (id !== 'get_direct_chat' && id !== 'get_direct_chat_context' && id !== 'search_direct_messages') throw new Error('Unexpected fixture RPC');
  if (payload.before && !fixture.allowOlder) throw new Error('Offline');
  const first = payload.before ? 1 : payload.after != null ? payload.after + 1 : Math.max(1, fixture.latest - 29);
  const last = payload.before ? payload.before - 1 : fixture.latest;
  const conversation: Conversation = { id: 'conversation', peerId, peer: message(1).sender, permission: 'allowed',
    lastSequence: fixture.latest, readSequence: fixture.read, unreadCount: fixture.latest - fixture.read, lastMessage: message(fixture.latest), updatedAt: message(1).createdAt };
  if (id === 'search_direct_messages') return { conversation, messages: [message(57)].filter(row => row.body.includes(payload.query || '')), nextCursor: null };
  return { conversation,
    messages: Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => message(first + i)),
    nextBefore: payload.after == null && first > 1 ? first : null, nextAfter: null,
    ...(id === 'get_direct_chat_context' ? { available: true, targetId: 'message-' + (fixture.read < fixture.latest ? fixture.read + 1 : fixture.latest),
      firstUnreadSequence: fixture.read < fixture.latest ? fixture.read + 1 : null, readBase: fixture.read, range: { start: first, end: last } } : {}) };
};
nakama.rpc = async <T,>(id: string, payload: unknown = {}) => await fixtureRpc(id, payload as Parameters<typeof fixtureRpc>[1]) as T;
await prepareFixtureLanguage('en');
export function Fixture() {
  useViewportMetrics();
  return <main className="discovery duel arena reference-paper messenger messenger--conversation">
    <ConversationScreen peerId={peerId} onOpenPlayer={() => {}} />
  </main>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Fixture /></StrictMode>);
// Mirrors account restoration arriving after a direct conversation route mounts.
setTimeout(() => useChatStore.getState().setOwner(ownerId), 50);
