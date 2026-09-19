import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import rpcWithSchema from '../../lib/rpc';
import { useCommunityScope } from './api';
import type { CommunityItem } from './contracts';

const mediaSchema = z.object({ dataUrl: z.string().max(262167).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/) });
function Photo({ image }: { image: CommunityItem['images'][number] }) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const scope = useCommunityScope();
  useEffect(() => {
    if (!ref.current || visible) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); } }, { rootMargin: '100px' });
    observer.observe(ref.current); return () => observer.disconnect();
  }, [visible]);
  const query = useQuery({ queryKey: ['admin', 'community-photo', scope, image.id], enabled: !!scope && visible,
    queryFn: () => rpcWithSchema('admin_community_media', { operation: 'read', imageId: image.id }, mediaSchema),
    staleTime: 30000, gcTime: 60000, retry: false });
  return <figure ref={ref} className="min-w-0 space-y-2">
    {query.data && scope ? <img src={query.data.dataUrl} alt={image.alt || 'Photo attached to this post'} width={image.width} height={image.height} className="max-h-[520px] w-full rounded-lg bg-slate-100 object-contain" />
      : <div className="grid min-h-32 place-items-center rounded-lg bg-slate-100 p-4 text-sm text-slate-600">{query.error ? <button onClick={() => void query.refetch()}>Photo unavailable. Retry</button> : <span role="status">Loading photo…</span>}</div>}
    {image.alt && <figcaption className="break-words text-xs text-slate-600">Description: {image.alt}</figcaption>}
  </figure>;
}
export function CommunityPhotos({ images }: { images: CommunityItem['images'] }) {
  if (!images.length) return null;
  return <div aria-label="Attached photos" className="my-4 grid min-w-0 gap-4">{images.map(image => <Photo key={image.id} image={image} />)}</div>;
}
