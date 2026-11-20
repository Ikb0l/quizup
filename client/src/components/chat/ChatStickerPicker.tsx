import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../../shared/lib/nakama';
import { bundledStickers, stickerKey, type ChatSticker } from '../../lib/chat-stickers';
import { loadChatExpressionPreferences, saveChatExpressionPreferences } from '../../lib/chat-expression-storage';
import { normalizeEmojiSearch } from '../../lib/chat-text';
import { ArrowLeftIcon, SearchIcon, SendIcon, ClockIcon, EmojiIcon, StarIcon, BookIcon } from '../ui/Icons';
import { StickerArt } from './StickerArt';
import { StickerChoice } from './StickerChoice';
const packIcons: Record<string, typeof EmojiIcon> = { faces: EmojiIcon, study: BookIcon, recent: ClockIcon, favorites: StarIcon };

export function ChatStickerPicker({ ownerId, onSend, onClose }: { ownerId: string; onSend: (sticker: ChatSticker) => Promise<boolean>; onClose: () => void }) {
  const { t, i18n } = useTranslation(), locale = i18n.language.startsWith('uz') ? 'uz' : 'en';
  const [stored] = useState(() => loadChatExpressionPreferences(ownerId));
  const [preferences, setPreferences] = useState(stored.value), [storageFailed, setStorageFailed] = useState(stored.failed);
  const [activeIds, setActiveIds] = useState<Set<string> | null>(null), [error, setError] = useState(false), [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState(''), [pack, setPack] = useState(stored.value.stickerPack), [selected, setSelected] = useState<ChatSticker | null>(null);
  const [sending, setSending] = useState(false), [sendFailed, setSendFailed] = useState(false);
  const preview = useRef<HTMLButtonElement>(null), lastSticker = useRef<string | null>(null), busy = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let active = true;
    void nakama.rpc<{ stickers: ChatSticker[] }>('get_direct_chat_stickers', {}).then(result => {
      if (active) { setActiveIds(new Set(result.stickers.map(stickerKey))); setError(false); }
    }, () => { if (active) setError(true); });
    return () => { active = false; };
  }, [ownerId, attempt]);
  useEffect(() => {
    if (selected) preview.current?.focus({ preventScroll: true });
    else if (lastSticker.current) scroll.current?.querySelector<HTMLButtonElement>('[data-sticker-key="' + lastSticker.current + '"]')?.focus({ preventScroll: true });
  }, [selected]);
  const send = async (sticker: ChatSticker) => {
    if (busy.current) return;
    busy.current = true; setSending(true); setSendFailed(false);
    try { if (await onSend(sticker)) onClose(); else setSendFailed(true); }
    catch { setSendFailed(true); }
    finally { busy.current = false; setSending(false); }
  };
  const term = normalizeEmojiSearch(query);
  const available = bundledStickers.filter(sticker => activeIds?.has(stickerKey(sticker)));
  const stickers = available.filter(sticker => term ? normalizeEmojiSearch([sticker.description.en, sticker.description.uz, ...sticker.keywords].join(' ')).includes(term)
    : pack === 'recent' ? preferences.recentStickers.includes(stickerKey(sticker)) : pack === 'favorites' ? preferences.favoriteStickers.includes(stickerKey(sticker)) : sticker.pack === pack)
    .sort((a, b) => pack === 'recent' && !term ? preferences.recentStickers.indexOf(stickerKey(a)) - preferences.recentStickers.indexOf(stickerKey(b)) : 0);
  const favorite = selected && preferences.favoriteStickers.includes(stickerKey(selected));
  return <>
    {selected ? <div className="chat-sticker-preview">
      <button ref={preview} type="button" className="duel-text-button" onClick={() => { if (!sending) { setSelected(null); setSendFailed(false); } }} disabled={sending}><ArrowLeftIcon size={18} />{t('chat.backToStickers')}</button>
      <StickerArt sticker={selected} /><h3>{selected.description[locale]}</h3>
      <button type="button" className="duel-text-button" aria-pressed={!!favorite} onClick={() => {
        const key = stickerKey(selected), favoriteStickers = favorite ? preferences.favoriteStickers.filter(value => value !== key) : [key, ...preferences.favoriteStickers].slice(0, 50);
        setPreferences({ ...preferences, favoriteStickers }); setStorageFailed(!saveChatExpressionPreferences(ownerId, { favoriteStickers }));
      }}>{t(favorite ? 'chat.removeFavoriteSticker' : 'chat.favoriteSticker')}</button>
      <button className="duel-button duel-button--wide" type="button" disabled={sending} onClick={() => void send(selected)}><SendIcon size={18} />{t(sending ? 'chat.sending' : 'chat.sendSticker')}</button>
    </div> : <>
      <label className="chat-search"><SearchIcon size={18} /><input type="search" value={query} maxLength={80} aria-label={t('chat.searchStickers')}
        placeholder={t('chat.searchStickers')} onChange={event => { setQuery(event.target.value); scroll.current?.scrollTo(0, 0); }} /></label>
      <div className="chat-expression__caption"><span>{t(query ? 'chat.stickers' : 'chat.stickerPack.' + pack)}</span></div>
      <div className="chat-expression__scroll" ref={scroll}>
        {!activeIds && !error && <p className="chat-status" role="status">{t('common.loading')}</p>}
        {error && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.stickerLoadFailed')} <button className="duel-text-button" onClick={() => setAttempt(value => value + 1)}>{t('common.retry')}</button></p>}
        {activeIds && !stickers.length && <p className="chat-status" role="status">{t('chat.noStickers')}</p>}
        <div className="chat-sticker-grid">{stickers.map(sticker => <StickerChoice key={stickerKey(sticker)} sticker={sticker} disabled={sending}
          onSend={() => void send(sticker)} onPreview={() => { lastSticker.current = stickerKey(sticker); setSelected(sticker); }} />)}</div>
      </div>
      <nav className="chat-expression__categories chat-sticker-packs" aria-label={t('chat.stickerPacks')}>
        {['recent', 'favorites', 'faces', 'study'].map(value => { const Icon = packIcons[value]; return <button type="button" key={value} aria-pressed={pack === value && !query}
          aria-label={t('chat.stickerPack.' + value)} title={t('chat.stickerPack.' + value)}
          onClick={() => { setPack(value); setQuery(''); scroll.current?.scrollTo(0, 0); setStorageFailed(!saveChatExpressionPreferences(ownerId, { stickerPack: value })); }}><Icon size={22} /></button>; })}
      </nav>
    </>}
    {sendFailed && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.stickerSendUnavailable')}</p>}
    {storageFailed && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.expressionStorageFailed')}</p>}
  </>;
}
