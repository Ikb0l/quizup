import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { useChatStore, type ChatMessage } from '../../stores/chatStore';
import { PlayerPortrait, SocialDialog } from '../social/SocialUI';
import { useAuthStore } from '../../stores/authStore';

const quickEmoji = [{ emoji: '👍', label: 0 }, { emoji: '❤️', label: 1 }, { emoji: '😂', label: 2 }, { emoji: '😮', label: 3 }, { emoji: '🎉', label: 5 }];
export function QuickReactions({ message, onChoose, onMore }: { message: ChatMessage; onChoose: (emoji: string | null) => void; onMore: () => void }) {
  const { t } = useTranslation();
  const owner = useChatStore(s => s.ownerId), allowed = useChatStore(s => s.conversation?.permission === 'allowed'), busy = useChatStore(s => !!s.reaction);
  const mine = message.reactions?.find(reaction => reaction.userId === owner)?.emoji;
  return <div className="chat-quick-reactions" role="group" aria-label={t('chat.reactToMessage')}>
    {quickEmoji.map(({ emoji, label }) => <button type="button" key={emoji} aria-label={t('chat.quickReaction.' + label)} aria-pressed={mine === emoji}
      disabled={busy || !allowed && mine !== emoji} onClick={() => onChoose(mine === emoji ? null : emoji)}>{emoji}</button>)}
    <button type="button" className="chat-quick-reactions__more" aria-label={t('chat.moreReactions')} disabled={busy || !allowed} onClick={onMore}><span aria-hidden="true">+</span></button>
  </div>;
}
export function ReactionChips({ message, onParticipants }: { message: ChatMessage; onParticipants: () => void }) {
  const { t } = useTranslation();
  const owner = useChatStore(s => s.ownerId), allowed = useChatStore(s => s.conversation?.permission === 'allowed'), busy = useChatStore(s => !!s.reaction);
  const pending = useChatStore(s => s.reaction), peer = useChatStore(s => s.conversation?.peer), user = useAuthStore(s => s.user);
  const updating = pending?.messageId === message.id && !pending.error;
  const reactions = updating ? [
    ...(message.reactions || []).filter(reaction => reaction.userId !== owner),
    ...(pending.emoji && owner ? [{ userId: owner, displayName: user?.displayName || t('chat.you'), emoji: pending.emoji, version: pending.version }] : []),
  ] : message.reactions || [];
  if (message.deletedAt || !reactions.length) return null;
  return <div className="chat-reactions" role="group" aria-label={t('chat.reactions')}>
    {[...new Set(reactions.map(reaction => reaction.emoji))].map(emoji => {
      const selected = reactions.some(reaction => reaction.emoji === emoji && reaction.userId === owner);
      const people = reactions.filter(reaction => reaction.emoji === emoji), count = people.length;
      return <button key={emoji} type="button" aria-pressed={selected} disabled={busy || !allowed && !selected}
        aria-label={t('chat.reactionCount', { emoji, count })} aria-busy={updating || undefined} title={t('chat.seeReactions')}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation(); onParticipants(); }}
        onKeyDown={event => { if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) { event.preventDefault(); onParticipants(); } }}
        onClick={() => void useChatStore.getState().changeReaction(message.id, selected ? null : emoji)}>
        <span className="chat-reaction__pill"><span className="chat-reaction__emoji" aria-hidden="true">{emoji}</span>
          <span className="chat-reaction__faces" aria-hidden="true">{people.slice(0, 3).map(person => <PlayerPortrait key={person.userId} name={person.displayName}
            src={person.userId === user?.userId ? user.photoUrl : person.userId === peer?.userId ? peer.avatarUrl : person.userId === message.sender.userId ? message.sender.avatarUrl : undefined} />)}</span>
          {count > 3 && <small>{count}</small>}
        </span>
      </button>;
    })}
  </div>;
}
export function ReactionParticipants({ message, onClose }: { message: ChatMessage; onClose: () => void }) {
  const { t } = useTranslation(), owner = useChatStore(s => s.ownerId);
  return <SocialDialog title={t('chat.reactions')} onClose={onClose}>
    <ul className="chat-reaction-people">{message.reactions?.map(reaction => <li key={reaction.userId}><span>{reaction.emoji}</span>{reaction.userId === owner ? t('chat.you') : reaction.displayName}</li>)}</ul>
  </SocialDialog>;
}
export function ReactionFeedback() {
  const { t } = useTranslation(), state = useChatStore(useShallow(state => ({ reaction: state.reaction, retryReaction: state.retryReaction, dismissReaction: state.dismissReaction }))), reaction = state.reaction;
  if (!reaction) return null;
  if (!reaction.error) return <span className="sr-only" role="status">{t('chat.savingReaction')}</span>;
  return <div className="chat-banner chat-preference-feedback" data-feedback="notice" role={reaction.error ? 'alert' : 'status'}>
    <span>{t(reaction.saving ? 'chat.savingReaction' : 'chat.errors.' + (reaction.error || 'connection'))}</span>
    {reaction.error && <>
      {reaction.error === 'connection' && <button className="duel-text-button" onClick={() => void state.retryReaction()}>{t('common.retry')}</button>}
      <button className="duel-text-button" onClick={state.dismissReaction}>{t('common.close')}</button>
    </>}
  </div>;
}
