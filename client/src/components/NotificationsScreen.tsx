import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useNotificationStore, type Notification } from '../stores/notificationStore';
import { useSettingsStore } from '../stores/settingsStore';
import { DiscoveryHeader, DiscoveryState } from './discovery/DiscoveryUI';
import { BellIcon, CheckIcon, TrophyIcon, UsersIcon, BoltIcon, BookIcon, RefreshIcon, SettingsIcon } from './ui/Icons';
import { notificationDestination, type NotificationDestination } from './activity/notificationDestination';

interface NotificationsScreenProps {
  onBack: () => void;
  onNavigate: (destination: NotificationDestination) => void;
  onOpenSettings: () => void;
}
function ActivityIcon({ type }: { type: string }) {
  if (type.startsWith('tournament') || type.startsWith('season') || type.startsWith('rank')) return <TrophyIcon size={22} />;
  if (type.startsWith('friend') || type.startsWith('saved_challenge')) return <UsersIcon size={22} />;
  if (type.startsWith('category')) return <BookIcon size={22} />;
  if (type.startsWith('match')) return <BoltIcon size={22} />;
  return <BellIcon size={22} />;
}
function dayKey(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'unknown' : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}
export function NotificationsScreen({ onBack, onNavigate, onOpenSettings }: NotificationsScreenProps) {
  const { t, i18n } = useTranslation();
  const { notifications, unreadCount, unreadOnly, isLoading, isLoadingMore, nextCursor, pendingRead,
    error, failedAction, fetchNotifications, loadMore, markAsRead, retry } = useNotificationStore();
  const appReducedMotion = useSettingsStore(s => s.settings.reducedMotion);
  const systemReducedMotion = useReducedMotion();
  const reduceMotion = appReducedMotion || systemReducedMotion;
  const filterRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { void fetchNotifications(); }, [fetchNotifications]);
  const visible = unreadOnly ? notifications.filter(n => !n.isRead) : notifications;
  const groups = useMemo(() => {
    const grouped = new Map<string, Notification[]>();
    for (const notification of visible) {
      const key = dayKey(notification.createdAt);
      grouped.set(key, [...(grouped.get(key) || []), notification]);
    }
    return [...grouped.entries()];
  }, [visible]);
  const today = dayKey(new Date().toISOString());
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterday = dayKey(yesterdayDate.toISOString());
  const groupLabel = (key: string, date: string) => key === today ? t('activity.today')
    : key === yesterday ? t('activity.yesterday') : key === 'unknown' ? t('activity.earlier')
      : new Date(date).toLocaleDateString(i18n.language, { month: 'long', day: 'numeric', year: 'numeric' });
  const mark = async (id: string) => {
    if (await markAsRead(id) && unreadOnly) filterRef.current?.focus();
  };
  return (
    <main className="discovery reference-paper activity-page content-scrollable" id="activity-screen">
      <div className="discovery-wrap">
        <DiscoveryHeader title={t('notifications.title')} onBack={onBack}>
          <button className="discovery-icon-button" aria-label={t('activity.refresh')} disabled={isLoading || isLoadingMore || !!pendingRead}
            onClick={() => void fetchNotifications()}><RefreshIcon size={21} /></button>
          <button className="discovery-icon-button" aria-label={t('reference.markAllRead')} disabled={!unreadCount || !!pendingRead}
            onClick={() => void mark('all')}><CheckIcon size={23} /></button>
        </DiscoveryHeader>
        <h1 className="sr-only">{t('notifications.title')}</h1>
        <div className="activity-tabs" role="group" aria-label={t('reference.activityFilter')}>
          <button aria-pressed={!unreadOnly} onClick={() => void fetchNotifications(false)}>{t('reference.allActivity')}</button>
          <button ref={filterRef} aria-pressed={unreadOnly} onClick={() => void fetchNotifications(true)}>
            {t('reference.unread')} {unreadCount > 0 && <span>{unreadCount > 99 ? '99+' : unreadCount}</span>}
          </button>
          <span className="activity-tabs__loading" role="status">{isLoading && visible.length > 0 ? t('activity.refreshing') : ''}</span>
        </div>
        {error && <div className="discovery-notice" role="alert">
          {t(failedAction?.kind === 'read' ? 'activity.readError' : 'reference.activityError')}{' '}
          <button onClick={() => void retry()} disabled={isLoading || isLoadingMore || !!pendingRead}>{t('common.retry')}</button>
        </div>}
        {isLoading && !visible.length ? <DiscoveryState loading title={t('common.loading')} /> : visible.length > 0 ? (
          <div className="activity-list" aria-busy={isLoadingMore}>
            {groups.map(([key, items]) => <section className="activity-group" key={key} aria-label={groupLabel(key, items[0].createdAt)}>
              <h2 className="activity-group__date">{groupLabel(key, items[0].createdAt)}</h2>
              <ul className="activity-group__items">
                <AnimatePresence initial={false}>
                  {items.map(notification => {
                    const target = notificationDestination(notification);
                    const date = new Date(notification.createdAt);
                    const progressionEvent = notification.type === 'progression_reward';
                    const savedEvent = notification.type.startsWith('saved_challenge_');
                    const savedVariant = notification.type === 'saved_challenge_invitation' ? 'invitation' : notification.type === 'saved_challenge_reminder' ? 'reminder' : 'completed';
                    const savedCopy = { friendName: String(notification.data?.friendName || ''), topicName: String(notification.data?.topicName || '') };
                    const displayTitle = savedEvent ? t('savedChallenge.' + savedVariant + 'Title', savedCopy) : progressionEvent ? t(notification.data?.titleKey === 'progression.correctionNotificationTitle' ? 'progression.correctionNotificationTitle' : 'progression.notificationTitle') : notification.title;
                    const displayBody = savedEvent ? t('savedChallenge.' + savedVariant + 'Body', savedCopy) : progressionEvent ? t(notification.data?.bodyKey === 'progression.correctionNotificationBody' ? 'progression.correctionNotificationBody' : 'progression.notificationBody') : notification.body;
                    return <motion.li key={notification.id} className="activity-item" data-unread={!notification.isRead}
                      initial={{ opacity: 0, y: reduceMotion ? 0 : 6 }} animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, x: reduceMotion ? 0 : 8 }} transition={{ duration: reduceMotion ? 0 : .18 }}>
                      <span className="activity-item__icon" aria-hidden="true"><ActivityIcon type={notification.type} /></span>
                      <div className="activity-item__body">
                        <h3>{displayTitle}</h3>
                        {displayBody && <p>{displayBody}</p>}
                        <div className="activity-item__meta">
                          {!Number.isNaN(date.getTime()) && <time dateTime={date.toISOString()} title={date.toLocaleString(i18n.language)}>
                            {date.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })}
                          </time>}
                          {target && <button className="activity-item__destination" onClick={() => {
                            if (!notification.isRead) void markAsRead(notification.id);
                            onNavigate(target);
                          }}>{t('activity.open.' + target.kind)}</button>}
                        </div>
                      </div>
                      <button className="activity-item__read" disabled={notification.isRead || !!pendingRead}
                        aria-label={t(notification.isRead ? 'activity.readLabel' : 'activity.markReadLabel', { title: displayTitle })}
                        onClick={() => void mark(notification.id)}>
                        {notification.isRead ? <CheckIcon size={17} /> : <span className="activity-item__unread" />}
                      </button>
                    </motion.li>;
                  })}
                </AnimatePresence>
              </ul>
            </section>)}
          </div>
        ) : !error && <div className="activity-empty">
          <span className="activity-empty__icon" aria-hidden="true"><BellIcon size={30} /><CheckIcon size={18} /></span>
          <h2>{t(unreadOnly ? 'reference.caughtUp' : 'activity.emptyTitle')}</h2>
          <p>{t(unreadOnly ? 'activity.unreadEmpty' : 'activity.emptyHint')}</p>
          {unreadOnly && <button className="discovery-text-button" onClick={() => void fetchNotifications(false)}>{t('activity.showAll')}</button>}
        </div>}
        {nextCursor && <div className="activity-more"><button className="discovery-button discovery-button--secondary"
          disabled={isLoading || isLoadingMore || !!pendingRead} onClick={() => void loadMore()}>
          {t(isLoadingMore ? 'common.loading' : 'activity.loadMore')}
        </button></div>}
        <footer className="activity-footer"><button onClick={onOpenSettings}><SettingsIcon size={17} />{t('activity.settings')}</button></footer>
      </div>
    </main>
  );
}
export default NotificationsScreen;
