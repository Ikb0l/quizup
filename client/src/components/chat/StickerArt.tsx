import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatSticker } from '../../lib/chat-stickers';

export function StickerArt({ sticker, compact = false }: { sticker: ChatSticker | null | undefined; compact?: boolean }) {
  return <StickerImage key={sticker?.id + ':' + sticker?.version} sticker={sticker} compact={compact} />;
}
function StickerImage({ sticker, compact }: { sticker: ChatSticker | null | undefined; compact: boolean }) {
  const { t, i18n } = useTranslation();
  const [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const description = sticker?.description[i18n.language.startsWith('uz') ? 'uz' : 'en'] || t('chat.sticker');
  return <span className={'chat-sticker-art' + (compact ? ' chat-sticker-art--compact' : '')}>
    {!sticker || failed ? <span className="chat-sticker-art__fallback" role="img" aria-label={description}>
      <span aria-hidden="true">▧</span>{!compact && <><span>{description}</span>{sticker && <button type="button" className="duel-text-button" onClick={() => { setFailed(false); setAttempt(attempt + 1); }}>{t('chat.retryStickerImage')}</button>}</>}
    </span> : <img src={sticker.assetPath + (attempt ? '?retry=' + attempt : '')} width={compact ? 40 : 180} height={compact ? 40 : 180}
      alt={description} draggable={false} onError={() => setFailed(true)} />}
  </span>;
}
