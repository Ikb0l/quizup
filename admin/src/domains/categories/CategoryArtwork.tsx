import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { readArtwork } from './artwork';

export function CategoryArtwork({ artworkId, iconUrl, name, icon, className = '' }: { artworkId?: string | null; iconUrl?: string; name: string; icon?: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [failed, setFailed] = useState('');
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); } }, { rootMargin: '150px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const image = useQuery({ queryKey: ['categoryArtwork', artworkId], queryFn: () => readArtwork(artworkId!), enabled: !!artworkId && visible, staleTime: Infinity, gcTime: 300000, retry: 1 });
  const src = artworkId ? image.data : iconUrl;
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0] || '').join('').toLocaleUpperCase() || '?';
  const symbol = icon && (/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(icon) || Array.from(icon).length === 1) ? icon : initials;
  return <span ref={ref} className={'category-artwork ' + className}>
    {src && failed !== src ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} /> : <span aria-hidden="true">{symbol}</span>}
    {(image.isError || (src && failed === src)) && <span className="category-artwork__error" title="Image unavailable">!</span>}
  </span>;
}
