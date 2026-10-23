import { useTranslation } from 'react-i18next';
import { announcementLanguage } from '../../../../lib/announcements';
import { announcementCopy } from '../announcements/copy';
import { ChevronRightIcon } from '../ui/Icons';
import '../../styles/announcement-entry.css';

export function AnnouncementActivityLink({ onOpen }: { onOpen: () => void }) {
  const { i18n } = useTranslation();
  return <button className="announcement-activity-link" onClick={onOpen}>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="m15 4-8 4H4v8h3l8 4V4Zm0 5h2a3 3 0 0 1 0 6h-2M7 16l1 5h3l-1-3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
    <span>{announcementCopy[announcementLanguage(i18n.language)].title}</span>
    <ChevronRightIcon size={18} />
  </button>;
}
