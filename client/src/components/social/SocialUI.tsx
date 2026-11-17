import { useId, useRef, useState, type ReactNode } from 'react';
import '../../styles/social-dialog.css';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useDialog } from '../../hooks/useDialog';
import { BookIcon, XIcon } from '../ui/Icons';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { TopicArtwork, SectionTitle } from '../discovery/DiscoveryUI';
import { useCategoryStore } from '../../stores/categoryStore';
import type { CategoryStat, DetailedProfile } from '../../stores/profileStore';
import { getPlayerInitials } from '../../lib/player-name';
import { useProfileImage } from '../../hooks/useProfileImage';

export function PlayerPortrait({
  name,
  src,
  framed = false,
}: {
  name: string;
  src?: string;
  framed?: boolean;
}) {
  const [failed, setFailed] = useState<string>();
  const media = useProfileImage(src);
  const imageSrc = media.status === 'ready' ? media.src : undefined;
  const tone = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 5;
  return (
    <span data-fallback={!imageSrc || imageSrc === failed ? 'true' : undefined} data-tone={tone} data-media-state={media.status} className={'social-portrait' + (framed ? ' social-portrait--framed' : '')} aria-hidden="true">
      <span className="social-portrait__fallback">{getPlayerInitials(name)}</span>
      {imageSrc && imageSrc !== failed && <img src={imageSrc} alt="" onError={() => setFailed(imageSrc)} />}
    </span>
  );
}
export function SocialDialog({
  title,
  onClose,
  children,
  footer,
  busy = false,
  variant,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  variant?: 'challenge' | 'award' | 'confirmation' | 'profile' | 'announcement';
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const bodyId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [motionPaused, setMotionPaused] = useState(false);
  useDialog({
    open: true,
    onClose: () => {
      if (!busy) onClose();
    },
    dialogRef: ref,
    initialFocusRef: closeRef,
  });
  return createPortal(
    <div
      className={'duel arena reference-paper duel-dialog-backdrop' + (variant === 'confirmation' ? ' social-confirm-backdrop' : variant === 'award' ? ' social-award-backdrop' : variant === 'announcement' ? ' announcement-backdrop' : '')}
      onClick={() => {
        if (!busy) onClose();
      }}
      role="presentation"
    >
      <div
        className={'duel-dialog social-dialog' + (variant ? ' social-dialog--' + variant : '')}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={variant === 'confirmation' ? bodyId : undefined}
        ref={ref}
        tabIndex={-1}
        data-motion-paused={variant === 'announcement' && motionPaused || undefined}
        onPointerDownCapture={variant === 'announcement' ? () => setMotionPaused(true) : undefined}
        onKeyDownCapture={variant === 'announcement' ? () => setMotionPaused(true) : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="duel-dialog__header">
          <h2 id={titleId}>{title}</h2>
          <button
            className="duel-icon-button"
            ref={closeRef}
            onClick={onClose}
            disabled={busy}
            aria-label={t('common.close')}
          >
            <XIcon size={22} />
          </button>
        </header>
        <div className="duel-dialog__body" id={bodyId}>{children}</div>
        {footer && <footer className="duel-dialog__footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
export function SocialEmpty({
  title,
  description,
  action,
  onAction,
}: {
  title: string;
  description?: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="social-empty" role="status">
      <BookIcon size={30} />
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {onAction && (
        <button className="duel-button" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}
export function ProfileStats({ profile }: { profile: DetailedProfile }) {
  const { t } = useTranslation();
  const stats = profile.globalStats;
  return (
    <div className="social-stats">
      <div>
        <strong><AnimatedNumber value={stats.gamesPlayed} /></strong>
        <span>{t('discovery.matches')}</span>
      </div>
      <div>
        <strong><AnimatedNumber value={stats.wins} duration={950} /></strong>
        <span>{t('discovery.wins')}</span>
      </div>
      <div>
        <strong>{stats.gamesPlayed ? <><AnimatedNumber value={Math.round((stats.wins / stats.gamesPlayed) * 100)} />%</> : '—'}</strong>
        <span>{t('social.winRate')}</span>
      </div>
    </div>
  );
}
export function TopicRecords({
  records,
  onOpenTopic,
}: {
  records: CategoryStat[];
  onOpenTopic: (id: string) => void;
}) {
  const { t } = useTranslation();
  const categories = useCategoryStore((s) => s.categories);
  const played = records.filter((record) => record.gamesPlayed > 0);
  return (
    <section className="social-section">
      <SectionTitle title={t('social.topicRecord')} />
      {played.length ? (
        <div className="social-topic-records">
          {played.map((record) => {
            const topic = categories.find((c) => c.id === record.categoryId);
            const content = (
              <>
                {topic ? <TopicArtwork topic={topic} /> : <BookIcon size={28} />}
                <span>
                  <strong>{topic?.name || record.categoryName}</strong>
                  <small>{t('social.recordSummary', { count: record.gamesPlayed, wins: record.wins })}</small>
                </span>
                <b>
                  {record.mmr}
                  <small>MMR</small>
                </b>
              </>
            );
            return topic ? (
              <button key={record.categoryId} onClick={() => onOpenTopic(topic.id)}>
                {content}
              </button>
            ) : (
              <div key={record.categoryId}>{content}</div>
            );
          })}
        </div>
      ) : (
        <SocialEmpty title={t('social.noTopicRecord')} description={t('social.noTopicRecordHint')} />
      )}
    </section>
  );
}
