import { tournamentOperationsNotice } from './activity/tournamentOperationsNotice';
import { useEffect, useMemo, useRef } from 'react';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { ListPager } from './ui/ListPager';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useNotificationStore, type Notification } from '../stores/notificationStore';
import { useSettingsStore } from '../stores/settingsStore';
import { DiscoveryHeader, DiscoveryState } from './discovery/DiscoveryUI';
import { BellIcon, CheckIcon, TrophyIcon, UsersIcon, ChallengeIcon, BoltIcon, BookIcon, RefreshIcon, SettingsIcon } from './ui/Icons';
import { notificationDestination, type NotificationDestination } from './activity/notificationDestination';
import { AnnouncementActivityLink } from './activity/AnnouncementActivityLink';
import { announcementLanguage } from '../../../lib/announcements';
import { announcementCopy } from './announcements/copy';

interface NotificationsScreenProps {
  onBack: () => void;
  onNavigate: (destination: NotificationDestination) => void;
  onOpenSettings: () => void;
  onOpenAnnouncements?: () => void;
}
function ActivityIcon({ type }: { type: string }) {
  if (type.startsWith('tournament') || type.startsWith('season') || type.startsWith('rank')) return <TrophyIcon size={22} />;
  if (type.includes('challenge')) return <ChallengeIcon size={22} />;
  if (type.startsWith('friend')) return <UsersIcon size={22} />;
  if (type.startsWith('category')) return <BookIcon size={22} />;
  if (type.startsWith('match')) return <BoltIcon size={22} />;
  return <BellIcon size={22} />;
}
function dayKey(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'unknown' : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}
export function NotificationsScreen({ onBack, onNavigate, onOpenSettings, onOpenAnnouncements }: NotificationsScreenProps) {
  const { t, i18n } = useTranslation();
  const { notifications, unreadCount, unreadOnly, isLoading, isLoadingMore, nextCursor, pendingRead,
    pageIndex, latestAvailable, error, failedAction, fetchNotifications, nextPage, previousPage, markAsRead, retry } = useNotificationStore();
  const appReducedMotion = useSettingsStore(s => s.settings.reducedMotion);
  const systemReducedMotion = useReducedMotion();
  const reduceMotion = appReducedMotion || systemReducedMotion;
  const filterRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { void fetchNotifications(); }, [fetchNotifications]);
  const scrollRef = useScreenScroll('notifications:' + unreadOnly + ':' + pageIndex, !!notifications.length || !isLoading);
  const visible = useMemo(() => unreadOnly ? notifications.filter(n => !n.isRead) : notifications, [unreadOnly, notifications]);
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
    <main ref={scrollRef} className="discovery reference-paper activity-page content-scrollable" id="activity-screen">
      <div className="discovery-wrap">
        <DiscoveryHeader title={t('notifications.title')} onBack={onBack}>
          <button className="discovery-icon-button" aria-label={t('activity.refresh')} disabled={isLoading || isLoadingMore || !!pendingRead}
            onClick={() => void fetchNotifications(unreadOnly, { latest: true })}><RefreshIcon size={21} /></button>
          <button className="discovery-icon-button" aria-label={t('reference.markAllRead')} disabled={!unreadCount || !!pendingRead}
            onClick={() => void mark('all')}><CheckIcon size={23} /></button>
        </DiscoveryHeader>
        <h1 className="sr-only">{t('notifications.title')}</h1>
        {onOpenAnnouncements && <AnnouncementActivityLink onOpen={onOpenAnnouncements} />}
        <div className="activity-tabs" role="group" aria-label={t('reference.activityFilter')}>
          <button aria-pressed={!unreadOnly} onClick={() => void fetchNotifications(false)}>{t('reference.allActivity')}</button>
          <button ref={filterRef} aria-pressed={unreadOnly} onClick={() => void fetchNotifications(true)}>
            {t('reference.unread')} {unreadCount > 0 && <span>{unreadCount > 99 ? '99+' : unreadCount}</span>}
          </button>
          <span className="activity-tabs__loading" role="status">{isLoading && visible.length > 0 ? t('activity.refreshing') : ''}</span>
        </div>
        {(pageIndex > 0 || latestAvailable) && <button className="activity-latest" disabled={isLoading || !!pendingRead}
          onClick={() => void fetchNotifications(unreadOnly, { latest: true })}><RefreshIcon size={16} />{t(latestAvailable ? 'activity.newUpdates' : 'activity.latest')}</button>}
        {error && <div className="discovery-notice" data-feedback="notice" role="alert">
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
                    const destinationLabel = target?.kind === 'announcement' ? announcementCopy[announcementLanguage(i18n.language)].read : target ? t('activity.open.' + target.kind) : '';
                    const date = new Date(notification.createdAt);
                    const progressionEvent = notification.type === 'progression_reward';
                    const savedEvent = notification.type.startsWith('saved_challenge_');
                    const championshipReminder = notification.type === 'season_championship_reminder';
                    const championshipEvent = championshipReminder || notification.type === 'season_championship_invitation';
                    const seasonEvent = ({ season_start: 'start', season_result: 'results', season_results: 'results', season_reward: 'reward' } as Record<string, string>)[notification.type];
                    const championshipTitle = championshipReminder ? 'championship.reminderNotificationTitle' : notification.data?.titleKey === 'championship.promotionNotificationTitle' ? 'championship.promotionNotificationTitle' : 'championship.invitationNotificationTitle';
                    const championshipBody = championshipReminder ? 'championship.reminderNotificationBody' : notification.data?.bodyKey === 'championship.promotionNotificationBody' ? 'championship.promotionNotificationBody' : 'championship.invitationNotificationBody';
                    const savedVariant = notification.type === 'saved_challenge_invitation' ? 'invitation' : notification.type === 'saved_challenge_reminder' ? 'reminder' : 'completed';
                    const savedCopy = { friendName: String(notification.data?.friendName || ''), topicName: String(notification.data?.topicName || '') };
                    const operationsCopy = tournamentOperationsNotice(t, notification.data, notification.body || '');
                    const displayTitle = operationsCopy ? operationsCopy.title : championshipEvent ? t(championshipTitle) : seasonEvent ? t('season.notifications.' + seasonEvent + 'Title') : savedEvent ? t('savedChallenge.' + savedVariant + 'Title', savedCopy) : progressionEvent ? t(notification.data?.titleKey === 'progression.correctionNotificationTitle' ? 'progression.correctionNotificationTitle' : 'progression.notificationTitle') : notification.title;
                    const displayBody = operationsCopy ? operationsCopy.body : championshipEvent ? t(championshipBody) : seasonEvent ? t('season.notifications.' + seasonEvent + 'Body') : savedEvent ? t('savedChallenge.' + savedVariant + 'Body', savedCopy) : progressionEvent ? t(notification.data?.bodyKey === 'progression.correctionNotificationBody' ? 'progression.correctionNotificationBody' : 'progression.notificationBody') : notification.body;
                    return <motion.li key={notification.id} className="activity-item" data-unread={!notification.isRead}
                      initial={{ opacity: 0, y: reduceMotion ? 0 : 6 }} animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, x: reduceMotion ? 0 : 8 }} transition={{ duration: reduceMotion ? 0 : .18 }}>
                      <button className="activity-item__open" disabled={!target}
                        aria-label={target ? destinationLabel + ': ' + displayTitle : undefined}
                        onClick={() => {
                          if (!target) return;
                          if (!notification.isRead) void markAsRead(notification.id);
                          onNavigate(target);
                        }}>
                        <span className="activity-item__icon" aria-hidden="true"><ActivityIcon type={notification.type} /></span>
                        <span className="activity-item__body">
                          <span className="activity-item__title">{displayTitle}</span>
                          {displayBody && <span className="activity-item__copy">{displayBody}</span>}
                          <span className="activity-item__meta">
                            {!Number.isNaN(date.getTime()) && <time dateTime={date.toISOString()} title={date.toLocaleString(i18n.language)}>
                              {date.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })}
                            </time>}
                            {target && <span className="activity-item__destination">{destinationLabel}</span>}
                          </span>
                        </span>
                      </button>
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
        {(nextCursor || pageIndex > 0) && <div className="activity-pagination"><ListPager page={pageIndex} hasNext={!!nextCursor}
          busy={isLoading || isLoadingMore || !!pendingRead} label={t('notifications.title')}
          onPrevious={() => void previousPage()} onNext={() => void nextPage()} /></div>}
        {!isLoading && !error && !nextCursor && visible.length > 0 && <p className="activity-end">{t('activity.end')}</p>}
        <footer className="activity-footer"><button onClick={onOpenSettings}><SettingsIcon size={17} />{t('activity.settings')}</button></footer>
      </div>
    </main>
  );
}
export default NotificationsScreen;
