import { useTranslation } from 'react-i18next';
import { announcementLanguage } from '../../../../lib/announcements';
import { announcementCopy } from './copy';
export function useAnnouncementLanguage() {
  const { i18n } = useTranslation();
  const language = announcementLanguage(i18n.resolvedLanguage || i18n.language);
  return { language, copy: announcementCopy[language] };
}
