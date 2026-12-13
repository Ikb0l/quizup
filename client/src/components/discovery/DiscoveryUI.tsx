import { createContext, useContext, memo, useRef, useState, type ReactNode } from 'react';
import { useCategoryArtwork } from '../../hooks/useCategoryArtwork';
import type { ArtworkPriority } from '../../shared/lib/categoryArtworkCache';
import { useTranslation } from 'react-i18next';
import type { Category } from '../../shared/types/game';
import { ArrowLeftIcon, BookIcon } from '../ui/Icons';
import { VectorMotion } from '../ui/VectorMotion';

function TopicSymbol({ topic }: { topic: Category }) {
  const subject = `${topic.id} ${topic.name}`;
  const page = topic.name.match(/(?:page|unit|lesson|level|lvl)\s*(\d+)/i)?.[1];
  const reading = /read|els|vocab|word|page/i.test(subject) || topic.categoryType === 'vocabulary';
  return (
    <svg className="topic-cover" viewBox="0 0 320 320" fill="none">
      <circle cx="258" cy="58" r="115" fill="#fff" opacity=".1" />
      <circle cx="30" cy="298" r="122" fill="#001b43" opacity=".12" />
      <path
        d="m52 54 5 12 13 5-13 5-5 13-5-13-13-5 13-5 5-12ZM267 224l4 10 11 4-11 4-4 11-4-11-11-4 11-4 4-10Z"
        fill="#fff"
        opacity=".75"
      />
      {reading ? (
        <g transform="rotate(-9 160 160)">
          <rect x="76" y="73" width="178" height="202" rx="19" fill="#142443" opacity=".2" />
          <path d="M78 75c0-10 8-18 18-18h141v193H96c-10 0-18-8-18-18V75Z" fill="#ffdc8e" />
          <path d="M78 225c0-10 8-18 18-18h141v36H96c-10 0-18-8-18-18Z" fill="#fff7e7" />
          <path d="M78 225V75c0-10 8-18 18-18h141v150H96c-10 0-18 8-18 18Z" fill="#fff6e4" />
          <path d="M99 58v149M107 221h117M107 233h117" stroke="#d8cdb3" strokeWidth="3" />
          <path d="M192 57h26v50l-13-9-13 9V57Z" fill="#ff635d" />
          <text
            x="163"
            y="171"
            textAnchor="middle"
            fontFamily="Georgia,serif"
            fontWeight="700"
            fontSize="74"
            fill="#293863"
          >
            {page || 'Aa'}
          </text>
        </g>
      ) : (
        <g>
          <path d="M71 117h174v131H71z" fill="#001b43" opacity=".2" transform="rotate(-8 160 160)" />
          <path
            d="M72 107c28-16 59-16 88 0 29-16 60-16 88 0v131c-28-16-59-16-88 0-29-16-60-16-88 0V107Z"
            fill="#fff6e4"
          />
          <path
            d="M160 110v119M90 133h47M90 151h47M90 169h34M180 133h47M180 151h47M180 169h34"
            stroke="#c7b997"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <path d="m136 73 24-35 24 35-24 34-24-34Z" fill="#ffdc8e" />
        </g>
      )}
    </svg>
  );
}

export const TopicArtwork = memo(function TopicArtwork({ topic, className = '', priority = 'auto' }: { topic: Category; className?: string; priority?: ArtworkPriority }) {
  const [failedUrl, setFailedUrl] = useState<string | undefined>();
  const artworkRef = useRef<HTMLSpanElement>(null);
  const tone = Array.from(topic.id).reduce((n, char) => n + char.charCodeAt(0), 0) % 6;
  const subject = `${topic.id} ${topic.name}`;
  const url = topic.iconUrl ||
    (/\btenses?\b/i.test(subject)
      ? '/art/tenses-cover.webp'
      : /\b(grammar|english)\b/i.test(subject)
        ? '/art/grammar-cover.webp'
        : undefined);
  const artwork = useCategoryArtwork({ id: topic.artworkId, url }, artworkRef, priority);
  const coverUrl = artwork.src;
  const ready = coverUrl && failedUrl !== coverUrl;
  return (
    <span ref={artworkRef} className={'topic-art topic-art--' + tone + ' topic-art--cover ' + className} data-artwork-state={ready ? 'ready' : artwork.loading ? 'loading' : 'fallback'} aria-hidden="true">
      {ready ? (
        <img src={coverUrl} alt="" width={320} height={320} onError={() => setFailedUrl(coverUrl)} />
      ) : !artwork.loading ? (
        <TopicSymbol topic={topic} />
      ) : null}
    </span>
  );
});
// A query update only redraws the matched text, leaving the memoized card,
// decoded artwork and cached topic names in place.
const TopicQuery = createContext('');
export function TopicMatches({ query, children }: { query: string; children: ReactNode }) {
  return <TopicQuery.Provider value={query.trim()}>{children}</TopicQuery.Provider>;
}

// Aliases and descriptions can match even when no part of the title does.
export function TopicName({ name, highlight }: { name: string; highlight?: string }) {
  const query = useContext(TopicQuery);
  const term = highlight?.trim() ?? query;
  const index = term ? name.toLowerCase().indexOf(term.toLowerCase()) : -1;
  if (!term || index < 0) return <>{name}</>;
  const end = index + term.length;
  return <>{name.slice(0, index)}<mark className="topic-match">{name.slice(index, end)}</mark>{name.slice(end)}</>;
}

export const TopicCard = memo(function TopicCard({
  topic,
  onOpen,
  following = false,
  subtitle,
  priority,
}: {
  topic: Category;
  onOpen: (id: string) => void;
  following?: boolean;
  subtitle?: string;
  priority?: ArtworkPriority;
}) {
  const { t } = useTranslation();
  return (
    <button className="topic-card" onClick={() => onOpen(topic.id)}>
      <TopicArtwork topic={topic} priority={priority} />
      <span className="topic-card__name"><TopicName name={topic.name} /></span>
      <span className="topic-card__caption">
        {subtitle ||
          (following ? t('discovery.following') : '') ||
          t(topic.categoryType === 'vocabulary' ? 'discovery.vocabulary' : 'discovery.exploreTopic')}
      </span>
    </button>
  );
});
export function SectionTitle({
  title,
  action,
  onAction,
}: {
  title: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div className="discovery-section-title">
      <h2>{title}</h2>
      {onAction && (
        <button className="discovery-text-button" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}
export function DiscoveryHeader({
  title,
  onBack,
  leading,
  children,
}: {
  title: string;
  onBack?: () => void;
  leading?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <header className="discovery-header">
      <div className="discovery-header__identity">
        {leading ||
          (onBack ? (
            <button className="discovery-icon-button" aria-label={t('common.back')} onClick={onBack}>
              <ArrowLeftIcon size={22} />
            </button>
          ) : (
            <span className="discovery-brand" aria-hidden="true" />
          ))}
        <span className="discovery-header__title">{title}</span>
      </div>
      <div className="discovery-header__actions">{children}</div>
    </header>
  );
}
export function DiscoveryState({
  title,
  description,
  action,
  onAction,
  loading = false,
  icon,
}: {
  title: string;
  description?: string;
  action?: string;
  onAction?: () => void;
  loading?: boolean;
  icon?: ReactNode;
}) {
  return (
    <div className="discovery-state" role="status">
      <span className={'discovery-state__icon ' + (loading ? 'discovery-state__icon--loading' : '')}>
        {loading ? <VectorMotion kind="loading" size={28} /> : icon || <BookIcon size={28} />}
      </span>
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {onAction && (
        <button className="discovery-button discovery-button--secondary" onClick={onAction}>
          {action}
        </button>
      )}
    </div>
  );
}
