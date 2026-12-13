import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../../shared/lib/nakama';
import { useChatStore, type ChatMessage, type Conversation } from '../../stores/chatStore';
import { SearchIcon, XIcon } from '../ui/Icons';
import { useChatMessagePreview } from './useChatMessagePreview';
import { StickerArt } from './StickerArt';

interface Results { messages: ChatMessage[]; nextCursor: string | null; conversation: Conversation }
function Highlight({ body, query }: { body: string; query: string }) {
  const index = body.toLowerCase().indexOf(query.toLowerCase());
  return index < 0 ? body : <>{body.slice(0, index)}<mark>{body.slice(index, index + query.length)}</mark>{body.slice(index + query.length)}</>;
}
export function ChatMessageSearch({ active, onClose, onJump }: { active: boolean; onClose: () => void; onJump: (id: string) => Promise<void> }) {
  const { t, i18n } = useTranslation();
  const preview = useChatMessagePreview();
  const owner = useChatStore(s => s.ownerId), peer = useChatStore(s => s.peerId);
  const version = useChatStore(s => s.conversation?.stateVersion ?? 0), revision = useChatStore(s => s.syncedRevision);
  const [query, setQuery] = useState(''), [result, setResult] = useState<Results | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(false), [error, setError] = useState(false);
  const epoch = useRef(0), input = useRef<HTMLInputElement>(null), pending = useRef(false);
  const term = query.trim();
  useEffect(() => { if (active) input.current?.focus(); }, [active]);
  useEffect(() => {
    const current = ++epoch.current;
    if (!term || !active || !peer) return;
    const timer = setTimeout(async () => {
      pending.current = true; setLoading(true); setError(false); setResult(null);
      try {
        const page = await nakama.rpc<Results>('search_direct_messages', { peerId: peer, query: term });
        if (epoch.current !== current) return;
        if ((page.conversation.stateVersion ?? 0) < (useChatStore.getState().memberStates[peer]?.stateVersion ?? 0)) return;
        setResult(page);
      } catch { if (epoch.current === current) setError(true); }
      finally { if (epoch.current === current) { pending.current = false; setLoading(false); } }
    }, 220);
    return () => { clearTimeout(timer); epoch.current = current + 1; pending.current = false; };
  }, [term, active, peer, owner, version, revision, attempt]);
  const more = async () => {
    if (pending.current || !peer || !result?.nextCursor) return;
    const current = epoch.current; pending.current = true; setLoading(true); setError(false);
    try {
      const page = await nakama.rpc<Results>('search_direct_messages', { peerId: peer, query: term, cursor: result.nextCursor });
      if (epoch.current !== current) return;
      if ((page.conversation.stateVersion ?? 0) < (useChatStore.getState().memberStates[peer]?.stateVersion ?? 0)) return;
      setResult({ ...page, messages: [...new Map([...result.messages, ...page.messages].map(message => [message.id, message])).values()] });
    } catch { if (epoch.current === current) setError(true); }
    finally { if (epoch.current === current) { pending.current = false; setLoading(false); } }
  };
  const messages = term && result && (result.conversation.stateVersion ?? 0) >= version && (result.conversation.lastRevision ?? 0) >= (revision ?? 0) ? result.messages : [];
  return <section className="chat-message-search" hidden={!active} aria-label={t('chat.searchMessages')} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
    <label className="chat-search"><SearchIcon size={18} /><input ref={input} type="search" maxLength={80} value={query}
      aria-label={t('chat.searchMessages')} placeholder={t('chat.searchMessages')} onChange={event => {
        const next = event.target.value;
        setQuery(next);
        if (next.trim() !== term) {
          setResult(null);
          setLoading(false);
          setError(false);
        }
      }} />
      <button className="chat-icon-button" aria-label={t('common.close')} onClick={onClose}><XIcon size={18} /></button></label>
    <div className="chat-message-search__results">
      {!term && <p className="chat-status">{t('chat.searchMessagesHint')}</p>}
      {term && !loading && result && !messages.length && <p className="chat-status" role="status">{t('chat.noMessageResults')}</p>}
      <ol>{messages.map(message => <li key={message.id}><button onClick={() => void onJump(message.id)}>
        <span><strong>{message.sender.userId === owner ? t('chat.you') : message.sender.displayName}</strong><time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString(i18n.language.startsWith('uz') ? 'uz' : 'en', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></span>
        <p dir="auto">{message.kind === 'sticker' && <StickerArt sticker={message.sticker} compact />}<Highlight body={preview(message)} query={term} /></p>
      </button></li>)}</ol>
      {loading && <p className="chat-status" role="status">{t('common.loading')}</p>}
      {error && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.searchMessagesFailed')} <button className="duel-text-button" onClick={() => result?.nextCursor ? void more() : setAttempt(value => value + 1)}>{t('common.retry')}</button></p>}
      {result?.nextCursor && <button className="duel-text-button chat-thread__older" disabled={loading} onClick={() => void more()}>{t('chat.moreResults')}</button>}
    </div>
  </section>;
}
