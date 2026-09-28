import { useCategoryArtwork } from '../../hooks/useCategoryArtwork';
import { useRef, useState } from 'react';
import { useCategoryStore } from '../../stores/categoryStore';

/** Reuse the topic's actual artwork, with local illustrations and initials as fallbacks. */
export function CommunityTopicArt({ id, name, topicKey }: { id: string; name: string; topicKey?: string }) {
  const category = useCategoryStore(state => state.categories.find(item => item.databaseId === id || item.id === topicKey));
  const [failedUrl, setFailedUrl] = useState<string>();
  const subject = (topicKey || '') + ' ' + name;
  const artworkRef = useRef<HTMLSpanElement>(null);
  const url = category?.iconUrl || (/geogra|world|earth|geograf/i.test(subject) ? '/art/search-world-map.svg'
    : /science|space|fan|astronom/i.test(subject) ? '/art/avatars/planet.svg'
    : /ielts|read|book|literatur|adabiyot/i.test(subject) ? '/art/library-cover.webp'
    : /grammar|language|english|ingliz/i.test(subject) ? '/art/grammar-cover.webp' : undefined);
  const { src, loading } = useCategoryArtwork({ id: category?.artworkId, url }, artworkRef);
  const ready = src && src !== failedUrl;
  const tone = Array.from(id).reduce((value, char) => value + char.charCodeAt(0), 0) % 5;
  return <span ref={artworkRef} className={'community-topic-art community-topic-art--' + tone} data-artwork-state={ready ? 'ready' : loading ? 'loading' : 'fallback'} aria-hidden="true">
    {!ready && !loading && <span>{name.split(/\s+/).slice(0, 2).map(word => word.slice(0, 1)).join('')}</span>}
    {ready && <img src={src} alt="" width={62} height={62} onError={() => setFailedUrl(src)} />}
  </span>;
}
