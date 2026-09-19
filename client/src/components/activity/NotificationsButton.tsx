import { useTranslation } from 'react-i18next';
import { useNotificationStore } from '../../stores/notificationStore';
import { BellIcon } from '../ui/Icons';

export function NotificationsButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  const unreadCount = useNotificationStore(state => state.unreadCount);
  return <button className="discovery-icon-button" onClick={onClick}
    title={t('notifications.title')}
    aria-label={unreadCount > 0 ? t('notifications.unread', { count: unreadCount }) : t('notifications.title')}>
    <BellIcon size={24} viewBox="4 4 16 16" />
    {unreadCount > 0 && <span className="discovery-unread" aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}
  </button>;
}
