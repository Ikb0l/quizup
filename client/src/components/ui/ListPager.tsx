import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftIcon, ChevronRightIcon } from './Icons';
import '../../styles/list-pager.css';

export function ListPager({ page, hasNext, busy = false, label, onPrevious, onNext }: {
  page: number; hasNext: boolean; busy?: boolean; label: string;
  onPrevious: () => void; onNext: () => void;
}) {
  const { t } = useTranslation();
  return <nav className="list-pager" aria-label={label}>
    <button disabled={busy || page === 0} onClick={onPrevious}><ArrowLeftIcon size={16} />{t('lists.previous')}</button>
    <span role="status">{t('lists.page', { number: page + 1 })}</span>
    <button disabled={busy || !hasNext} onClick={onNext}>{t('lists.next')}<ChevronRightIcon size={16} /></button>
  </nav>;
}

/** Bounded views over small lists already needed by the social relationship store. */
export function PagedList<T>({ items, size = 10, label, children }: {
  items: T[]; size?: number; label: string; children: (items: T[]) => ReactNode;
}) {
  const [requestedPage, setPage] = useState(0);
  const page = Math.min(requestedPage, Math.max(0, Math.ceil(items.length / size) - 1));
  return <>
    {children(items.slice(page * size, (page + 1) * size))}
    {items.length > size && <ListPager page={page} hasNext={(page + 1) * size < items.length} label={label}
      onPrevious={() => setPage(page - 1)} onNext={() => setPage(page + 1)} />}
  </>;
}
