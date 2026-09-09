import { useState } from 'react';
import type { ReportedMessage } from '../domains/reports/contracts';
import '../styles/chat-emoji-font.css';

export function ReportedMessageContent({ message }: { message: ReportedMessage }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const sticker = message.sticker;
  return <div className="mt-3 space-y-3 text-sm leading-relaxed">
    {message.deletedAt ? <p className="italic text-slate-600">Message deleted before this report was submitted.</p>
      : message.kind === 'sticker' && sticker ? <figure>
        <div className="flex h-40 w-40 items-center justify-center rounded-lg bg-white">
          {failed ? <button type="button" className="p-3 text-primary-700 underline" onClick={() => { setAttempt(attempt + 1); setFailed(false); }}>Retry sticker image</button>
            : <img src={sticker.assetPath + (attempt ? '?retry=' + attempt : '')} width={160} height={160} alt={sticker.description.en} className="h-40 w-40 object-contain" onError={() => setFailed(true)} />}
        </div>
        <figcaption className="mt-2 text-slate-600">Sticker: {sticker.description.en} / {sticker.description.uz} · {sticker.id} v{sticker.version}</figcaption>
      </figure> : <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.body}</p>}
    {!message.deletedAt && message.reactions?.length ? <ul aria-label="Reactions saved with this report" className="flex flex-wrap gap-2">
      {message.reactions.map(reaction => <li key={reaction.userId} className="rounded-lg bg-slate-100 px-3 py-1"><span style={{ fontFamily: "'BK Chat Emoji', 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif" }}>{reaction.emoji}</span> — {reaction.displayName}</li>)}
    </ul> : null}
  </div>;
}
