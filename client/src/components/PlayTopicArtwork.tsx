import type { Category } from '../shared/types/game';
import { TopicArtwork } from './discovery/DiscoveryUI';

/** Purpose-drawn subject marks for unconfigured covers. Uploaded artwork wins. */
export function PlayTopicArtwork({ topic }: { topic: Category }) {
  const subject = topic.name.toLocaleLowerCase();
  const kind = /science|physics|fizika|tabiiy/.test(subject) ? 'science'
    : /history|tarix/.test(subject) ? 'history'
    : /geograph|geograf/.test(subject) ? 'geography'
    : /\biq\b|mantiq|logic/.test(subject) ? 'iq' : null;
  if (topic.iconUrl || topic.artworkId || !kind) return <TopicArtwork topic={topic} />;
  return <span className={'topic-art play-picker__subject-art play-picker__subject-art--' + kind} aria-hidden="true">
    <svg viewBox="0 0 120 120" fill="none">
      {kind === 'iq' ? <g transform="rotate(-10 60 60)">
        <path d="M26 30h23a12 12 0 1 1 22 0h21v23a12 12 0 1 1 0 22v21H68a12 12 0 1 0-22 0H26V73a12 12 0 1 0 0-22Z" fill="#fff2ce" />
        <path d="M26 30h23a12 12 0 1 1 22 0h21L60 62Z" fill="#ffce69" />
        <path d="M18 8v16m-8-8h16" stroke="white" strokeWidth="3" />
      </g> : kind === 'science' ? <g stroke="currentColor" strokeWidth="2.5">
        <ellipse cx="60" cy="60" rx="46" ry="18" transform="rotate(-30 60 60)" />
        <ellipse cx="60" cy="60" rx="46" ry="18" transform="rotate(30 60 60)" />
        <ellipse cx="60" cy="60" rx="46" ry="18" transform="rotate(90 60 60)" />
        <circle cx="60" cy="60" r="7" fill="currentColor" stroke="none" />
        <circle cx="98" cy="37" r="5" fill="#ff5056" stroke="#16191f" strokeWidth="3" />
        <circle cx="60" cy="106" r="5" fill="#ff5056" stroke="#16191f" strokeWidth="3" />
      </g> : kind === 'history' ? <g stroke="currentColor" strokeWidth="3" strokeLinejoin="round">
        <path d="M16 40 60 18l44 22H16Z" fill="currentColor" fillOpacity=".12" />
        <path d="M18 48h84M17 99h86M11 106h98M26 49v42m11-42v42m17-42v42m12-42v42m17-42v42m11-42v42" />
        <path d="M22 92h19m9 0h20m9 0h19" stroke="#ff5056" />
        <circle cx="60" cy="32" r="3" fill="currentColor" stroke="none" />
      </g> : <g transform="scale(1.875)">
        <circle fill="#fff" opacity=".09" cx="57" cy="4" r="24" />
        <g transform="rotate(18 32 30)">
          <path d="M17 14a23 23 0 1 0 32 33" stroke="#233e53" strokeWidth="4" strokeLinecap="round" />
          <circle cx="33" cy="29" r="18.5" fill="#a9e7fa" />
          <path d="m17 20 6-6 4-2 5 3-3 5 3 4-6 3 2 4-7-4-6-3Zm13 10 4 1 5 4-7 11-3-9-2-3Zm11-17-2 8-4 3 4 2 1 7 4 2 2-3 5-2-1-8-4-6Z" fill="#18836e" />
        </g>
        <path d="M25 56h15" stroke="#f9d986" strokeWidth="4" strokeLinecap="round" />
        <path d="M51 6v8m-4-4h8" stroke="#fff" strokeWidth="1.7" />
      </g>}
    </svg>
  </span>;
}
