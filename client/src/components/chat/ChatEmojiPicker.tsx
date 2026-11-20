import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useDialog } from '../../hooks/useDialog';
import { loadChatExpressionPreferences, saveChatExpressionPreferences } from '../../lib/chat-expression-storage';
import { normalizeEmojiSearch } from '../../lib/chat-text';
import { SearchIcon, XIcon, ClockIcon, EmojiIcon, UsersIcon, LeafIcon, AppleIcon, TrophyIcon, GlobeIcon, BookIcon, HeartIcon, FlagIcon } from '../ui/Icons';
import type { ChatSticker } from '../../lib/chat-stickers';
import { ChatStickerPicker } from './ChatStickerPicker';

interface EmojiVariant { unicode: string; en: string; uz: string; tone?: number | number[]; aliases?: string[] }
interface EmojiEntry extends EmojiVariant { group: number; skins?: EmojiVariant[] }
interface EmojiCatalogue { entries: EmojiEntry[] }
type RawVariant = [string, string, string, number | number[]];
type RawEmoji = [string, string, string, number, string[], RawVariant[]];
const groups = [0, 1, 3, 4, 5, 6, 7, 8, 9];
const groupIcons: Record<string, typeof EmojiIcon> = { recent: ClockIcon, 0: EmojiIcon, 1: UsersIcon, 3: LeafIcon, 4: AppleIcon, 5: TrophyIcon, 6: GlobeIcon, 7: BookIcon, 8: HeartIcon, 9: FlagIcon };
const tones = ['#edc446', '#f4d2b7', '#dfb08d', '#bb8863', '#936446', '#66452e'];
export function ChatEmojiPicker({ ownerId, onSelect, onClose, onSendSticker, reaction = false }: {
  ownerId: string; onSelect: (emoji: string) => boolean; onClose: () => void; onSendSticker?: (sticker: ChatSticker) => Promise<boolean>; reaction?: boolean;
}) {
  const { t, i18n } = useTranslation(), title = useId();
  const ref = useRef<HTMLDivElement>(null), close = useRef<HTMLButtonElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [stored] = useState(() => loadChatExpressionPreferences(ownerId));
  const [preferences, setPreferences] = useState(stored.value), [storageFailed, setStorageFailed] = useState(stored.failed);
  const [data, setData] = useState<EmojiCatalogue | null>(null), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState(''), [group, setGroup] = useState(stored.value.recentEmoji.length ? 'recent' : '0');
  const [limit, setLimit] = useState(96), [tooLong, setTooLong] = useState(false);
  const [tab, setTab] = useState<'emoji' | 'stickers'>(onSendSticker ? stored.value.lastTab : 'emoji');
  const [toneOpen, setToneOpen] = useState(false);
  const locale = i18n.language.startsWith('uz') ? 'uz' : 'en';
  useDialog({ open: true, onClose, dialogRef: ref, initialFocusRef: close, restoreFocus: false });
  useEffect(() => {
    let active = true;
    void import('../../lib/chat-emoji-data.json').then(module => { if (active) { setData({ entries: (module.default.entries as unknown as RawEmoji[]).map(([unicode, en, uz, group, aliases, skins]) => ({ unicode, en, uz, group, aliases, skins: skins.map(([unicode, en, uz, tone]) => ({ unicode, en, uz, tone })) })) }); setFailed(false); } }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);
  const variants = useMemo(() => new Map(data?.entries.flatMap(entry => [entry, ...(entry.skins || [])]).map(entry => [entry.unicode, entry]) || []), [data]);
  const entries = useMemo(() => {
    if (!data) return [];
    const term = normalizeEmojiSearch(query);
    if (!term && group === 'recent') return preferences.recentEmoji.map(emoji => variants.get(emoji)).filter((entry): entry is EmojiVariant => !!entry);
    return data.entries.filter(entry => term ? normalizeEmojiSearch([entry.en, entry.uz, entry.unicode, ...(entry.aliases || []), ...(entry.skins || []).flatMap(skin => [skin.en, skin.uz, skin.unicode])].join(' ')).includes(term) : entry.group === Number(group))
      .map(entry => entry.skins?.find(skin => skin.tone === preferences.skinTone || Array.isArray(skin.tone) && skin.tone.every(tone => tone === preferences.skinTone)) || entry);
  }, [data, query, group, preferences, variants]);
  const save = (next: typeof preferences) => { setPreferences(next); setStorageFailed(!saveChatExpressionPreferences(ownerId, { recentEmoji: next.recentEmoji, skinTone: next.skinTone })); };
  return createPortal(<div className="chat-expression-backdrop reference-paper" onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="chat-expression" ref={ref} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1}>
      <header><h2 id={title} className={onSendSticker ? 'sr-only' : undefined}>{t(reaction ? 'chat.reactToMessage' : 'chat.' + tab)}</h2>
      {onSendSticker && <div className="chat-expression__tabs" role="group" aria-label={t('chat.expressionType')}>
        {(['emoji', 'stickers'] as const).map(value => <button key={value} type="button" aria-pressed={tab === value} onClick={() => {
          setTab(value); setStorageFailed(!saveChatExpressionPreferences(ownerId, { lastTab: value }));
        }}>{t('chat.' + value)}</button>)}
      </div>}
      <button ref={close} className="chat-icon-button" aria-label={t('common.close')} onClick={onClose}><XIcon size={20} /></button></header>
      {tab === 'stickers' && onSendSticker ? <ChatStickerPicker ownerId={ownerId} onSend={onSendSticker} onClose={onClose} /> : <>
      <div className="chat-search"><SearchIcon size={18} /><input type="search" value={query} maxLength={80} aria-label={t('chat.searchEmoji')}
        placeholder={t('chat.searchEmoji')} onChange={event => { setQuery(event.target.value); setLimit(96); scroll.current?.scrollTo(0, 0); }} />
        <button className="chat-expression__tone-toggle" type="button" aria-label={t('chat.skinTone')} aria-expanded={toneOpen} onClick={() => setToneOpen(value => !value)}>
          <span style={{ backgroundColor: tones[preferences.skinTone] }} aria-hidden="true" />
        </button>
      </div>
      <div className="chat-expression__caption"><span>{query ? t('chat.emoji') : t(group === 'recent' ? 'chat.recentEmoji' : 'chat.emojiGroups.' + group)}</span></div>
      {toneOpen && <div className="chat-expression__tones" role="group" aria-label={t('chat.skinTone')}>
        {tones.map((color, tone) => <button key={tone} type="button" aria-label={t('chat.skinTones.' + tone)} aria-pressed={preferences.skinTone === tone}
          onClick={() => { save({ ...preferences, skinTone: tone }); setToneOpen(false); ref.current?.querySelector<HTMLButtonElement>('.chat-expression__tone-toggle')?.focus(); }}><span style={{ backgroundColor: color }} aria-hidden="true" /></button>)}
      </div>}
      <div className="chat-expression__scroll" ref={scroll}>
        {!data && !failed && <p className="chat-status" role="status">{t('common.loading')}</p>}
        {failed && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.emojiLoadFailed')} <button className="duel-text-button" onClick={() => setAttempt(value => value + 1)}>{t('common.retry')}</button></p>}
        {data && !entries.length && <p className="chat-status" role="status">{t(group === 'recent' && !query ? 'chat.noRecentEmoji' : 'chat.noEmojiResults')}</p>}
        <div className="chat-expression__emoji">{entries.slice(0, limit).map(entry => <button key={entry.unicode} title={entry[locale]} aria-label={entry[locale]} onClick={() => {
          if (!onSelect(entry.unicode)) { setTooLong(true); return; }
          save({ ...preferences, recentEmoji: [entry.unicode, ...preferences.recentEmoji.filter(emoji => emoji !== entry.unicode)].slice(0, 30) });
          onClose();
        }}>{entry.unicode}</button>)}</div>
        {entries.length > limit && <button className="duel-text-button chat-expression__more" onClick={() => setLimit(value => value + 96)}>{t('chat.moreEmoji')}</button>}
      </div>
      <nav className="chat-expression__categories" aria-label={t('chat.emojiCategory')}>
        {['recent', ...groups.map(String)].map(value => { const Icon = groupIcons[value]; return <button key={value} type="button" aria-pressed={group === value && !query}
          aria-label={t(value === 'recent' ? 'chat.recentEmoji' : 'chat.emojiGroups.' + value)}
          title={t(value === 'recent' ? 'chat.recentEmoji' : 'chat.emojiGroups.' + value)}
          onClick={() => { setGroup(value); setQuery(''); setLimit(96); scroll.current?.scrollTo(0, 0); }}><Icon size={22} /></button>; })}
      </nav>
      {tooLong && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.messageTooLong')}</p>}
      {storageFailed && <p className="chat-banner" data-feedback="notice" role="alert">{t('chat.expressionStorageFailed')}</p>}
      </>}
    </div>
  </div>, document.body);
}
