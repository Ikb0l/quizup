import type { Category } from '../shared/types/game';
import { TopicArtwork } from './discovery/DiscoveryUI';

/** Purpose-drawn subject marks for unconfigured covers. Uploaded artwork wins. */
export function PlayTopicArtwork({ topic }: { topic: Category }) {
  const subject = topic.name.toLocaleLowerCase();
  const kind = /science|physics|fizika|tabiiy/.test(subject) ? 'science'
    : /history|tarix/.test(subject) ? 'history'
    : /geograph|geograf/.test(subject) ? 'geography' : null;
  if (topic.iconUrl || topic.artworkId || !kind) return <TopicArtwork topic={topic} priority="high" />;
  return <span className={'topic-art play-picker__subject-art play-picker__subject-art--' + kind} aria-hidden="true">
    <svg viewBox="0 0 120 120" fill="none">
      {kind === 'science' ? <g stroke="currentColor" strokeWidth="2.5">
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
      </g> : <g stroke="currentColor" strokeWidth="2.5">
        <circle cx="60" cy="60" r="44" />
        <ellipse cx="60" cy="60" rx="19" ry="44" />
        <path d="M17 60h86M24 36h72M24 84h72" strokeOpacity=".4" />
        <path d="m46 20-4 12 9 8-5 14 11 6 2 16 12 9 8-11-2-12 11-13-9-11-11-3-5-13" fill="#ff5056" fillOpacity=".85" stroke="none" />
      </g>}
    </svg>
  </span>;
}
