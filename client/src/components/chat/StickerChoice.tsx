import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { stickerKey, type ChatSticker } from '../../lib/chat-stickers';
import { StickerArt } from './StickerArt';

/** Tap sends; a deliberate hold or context-menu gesture previews. Scrolling never sends. */
export function StickerChoice({ sticker, disabled, onSend, onPreview }: {
  sticker: ChatSticker; disabled: boolean; onSend: () => void; onPreview: () => void;
}) {
  const { t, i18n } = useTranslation();
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const cancel = () => { if (hold.current) clearTimeout(hold.current); hold.current = null; };
  useEffect(() => cancel, []);
  const preview = () => { cancel(); suppressClick.current = true; onPreview(); };
  return <button type="button" disabled={disabled} data-sticker-key={stickerKey(sticker)}
    aria-label={t('chat.sendNamedSticker', { description: sticker.description[i18n.language.startsWith('uz') ? 'uz' : 'en'] })}
    title={t('chat.stickerPreviewGesture')}
    onPointerDown={event => {
      suppressClick.current = false;
      if (event.pointerType === 'mouse') return;
      start.current = { x: event.clientX, y: event.clientY };
      hold.current = setTimeout(preview, 500);
    }}
    onPointerMove={event => {
      if (start.current && Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 8) {
        cancel(); suppressClick.current = true;
      }
    }}
    onPointerUp={() => { cancel(); start.current = null; }}
    onPointerCancel={() => { cancel(); start.current = null; suppressClick.current = true; }}
    onContextMenu={event => { event.preventDefault(); preview(); }}
    onKeyDown={event => { if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) { event.preventDefault(); preview(); } }}
    onClick={() => { if (!suppressClick.current) onSend(); suppressClick.current = false; }}>
    <StickerArt sticker={sticker} compact />
  </button>;
}
