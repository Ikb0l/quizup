import { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatMessage } from '../../stores/chatStore';
import { CheckIcon, MoreIcon, ReplyIcon, TrashIcon } from '../ui/Icons';
import { StickerArt } from './StickerArt';
import { ReactionChips } from './ChatReactions';
import { useChatMessagePreview } from './useChatMessagePreview';
import { standaloneEmojiCount } from '../../lib/chat-text';

export const MessageBubble = memo(function MessageBubble({ message, own, grouped, onOptions, onReply, onJump, highlighted, onReactions }: {
  onJump?: (id: string) => void; highlighted?: boolean;
  onReactions?: (message: ChatMessage) => void;
  message: ChatMessage; own: boolean; grouped: boolean; onOptions: (message: ChatMessage, anchor: DOMRect) => void; onReply?: (message: ChatMessage) => void;
}) {
  const { t, i18n } = useTranslation();
  const preview = useChatMessagePreview();
  const emojiCount = message.deletedAt || message.kind === 'sticker' ? 0 : standaloneEmojiCount(message.body || '');
  const sticker = message.kind === 'sticker' && !message.deletedAt;
  const gesture = useRef<{ x: number; y: number; distance: number; horizontal: boolean } | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [drag, setDrag] = useState(0);
  const cancelHold = () => { if (hold.current) clearTimeout(hold.current); hold.current = null; };
  useEffect(() => () => cancelHold(), []);
  const finish = (commit: boolean) => {
    cancelHold();
    if (commit && gesture.current?.horizontal && gesture.current.distance >= 64 && onReply) onReply(message);
    gesture.current = null; setDrag(0);
  };
  const time = new Date(message.createdAt).toLocaleTimeString(i18n.language.startsWith('uz') ? 'uz' : 'en', { hour: '2-digit', minute: '2-digit' });
  return <li className={'chat-message' + (own ? ' chat-message--own' : '') + (grouped ? ' chat-message--grouped' : '') + (sticker ? ' chat-message--sticker' : '') + (highlighted ? ' chat-message--highlight' : '')}
    data-message-id={message.id} data-sequence={message.sequence} onPointerDown={event => {
      if (event.pointerType === 'mouse' || (event.target as HTMLElement).closest('button')) return;
      const element = event.currentTarget;
      gesture.current = { x: event.clientX, y: event.clientY, distance: 0, horizontal: false };
      hold.current = setTimeout(() => { hold.current = null; gesture.current = null; setDrag(0); onOptions(message, element.getBoundingClientRect()); }, 500);
    }} onPointerMove={event => {
      const current = gesture.current; if (!current) return;
      const x = event.clientX - current.x, y = event.clientY - current.y;
      if (Math.abs(x) > 8 || Math.abs(y) > 8) cancelHold();
      if (!onReply || (!current.horizontal && Math.abs(y) > Math.abs(x))) return;
      if (x > 12 && x > Math.abs(y) * 1.4) current.horizontal = true;
      if (current.horizontal) { current.distance = Math.max(0, x); setDrag(Math.min(80, current.distance * .7)); }
    }} onPointerUp={() => finish(true)} onPointerCancel={() => finish(false)} onContextMenu={event => {
      event.preventDefault(); onOptions(message, event.currentTarget.getBoundingClientRect());
    }}>
    {drag > 0 && <span className="chat-message__reply-cue" aria-hidden="true" style={{ opacity: Math.min(1, drag / 45) }}><ReplyIcon size={20} /></span>}
    <div className={'chat-message__bubble' + (message.deletedAt ? ' chat-message__bubble--deleted' : '') + (emojiCount ? ' chat-message__bubble--emoji' : '') + (sticker ? ' chat-message__bubble--sticker' : '') + (drag ? ' chat-message__bubble--dragging' : '')}
      data-emoji-count={emojiCount || undefined}
      style={drag ? { transform: `translateX(${drag}px)` } : undefined}>
      <span className="sr-only">{own ? t('chat.you') : message.sender.displayName}: </span>
      {message.replyTo && !message.deletedAt && <button className="chat-message__quote" disabled={!onJump || message.replyTo.unavailable || !!message.replyTo.deletedAt}
        aria-label={t('chat.jumpToOriginal')} onClick={() => onJump?.(message.replyTo!.id)}>
        <strong>{message.replyTo.unavailable ? t('chat.reply') : message.replyTo.sender?.userId === message.sender.userId && own ? t('chat.you') : message.replyTo.sender?.displayName}</strong>
        <span>{message.replyTo.kind === 'sticker' && message.replyTo.sticker && !message.replyTo.deletedAt && !message.replyTo.unavailable && <StickerArt sticker={message.replyTo.sticker} compact />}{preview(message.replyTo)}</span>
      </button>}
      {message.kind === 'sticker' && !message.deletedAt ? <StickerArt sticker={message.sticker} />
        : <p dir="auto">{message.deletedAt && <TrashIcon size={14} />}{preview(message)}</p>}
      <div className="chat-message__footer">
      {onReactions && <ReactionChips message={message} onParticipants={() => onReactions(message)} />}
      <div className="chat-message__meta">
        {message.editedAt && !message.deletedAt && <span>{t('chat.edited')}</span>}
        <time dateTime={message.createdAt}>{time}</time>
        {own && !message.deletedAt && <span className="chat-message__saved" role="img" aria-label={t('chat.sent')} title={t('chat.sent')}><CheckIcon size={14} /></span>}
      </div>
      </div>
    </div>
    <button className="chat-icon-button chat-message__options" aria-label={t('chat.messageOptionsAt', { time })}
      onClick={event => onOptions(message, event.currentTarget.getBoundingClientRect())}><MoreIcon size={19} /></button>
  </li>;
});
