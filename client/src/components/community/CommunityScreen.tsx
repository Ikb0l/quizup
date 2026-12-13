import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommunityRead } from '../../hooks/useCommunity';
import { useScreenScroll } from '../../hooks/useScreenScroll';
import { useAuthStore } from '../../stores/authStore';
import { DiscoveryHeader } from '../discovery/DiscoveryUI';
import { NotificationsButton } from '../activity/NotificationsButton';
import { AnnouncementActivityLink } from '../activity/AnnouncementActivityLink';
import { openCommunity } from '../../lib/community-navigation';
import { CommunityError } from './CommunityUI';
import { CommunityMenu } from './CommunityMenu';
import { SearchIcon } from '../ui/Icons';
import { CommunityFeed } from './CommunityFeed';
import { CommunityDetail } from './CommunityDetail';
import { CommunityComposer } from './CommunityComposer';
import { CommunityPreferences } from './CommunityPreferences';
import type { CommunityConfig } from '../../shared/types/community';
import '../../styles/community.css';

export function CommunityScreen({ onBack, onOpenPlayer, onOpenTopic, onOpenNotifications, onOpenAnnouncements }: { onBack: () => void; onOpenPlayer: (id: string) => void; onOpenTopic: (id: string) => void; onOpenNotifications: () => void; onOpenAnnouncements?: () => void }) {
  const { t } = useTranslation();
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const owner = useAuthStore(s => s.user?.userId || '');
  const url = new URL(window.location.hash.replace(/^#/, ''), window.location.origin);
  let parts: string[] = [];
  try { parts = url.pathname.split('/').slice(2).map(decodeURIComponent); } catch { /* Invalid links show unavailable below. */ }
  const section = parts[0] || 'following';
  const feed = ['following', 'discover', 'saved', 'search', 'topic', 'profile', 'mine'].includes(section);
  const scroll = useScreenScroll('community:' + url.pathname + url.search, !!config.data);
  const topic = config.data?.topics.find(topic => topic.id === parts[1] || topic.key === parts[1]);
  return <main ref={scroll} className="discovery arena reference-paper community-page content-scrollable"><div className="discovery-wrap community-wrap"><DiscoveryHeader title={t('community.title')} onBack={['following', 'discover', 'saved', 'search'].includes(section) ? undefined : onBack}>
    <NotificationsButton onClick={onOpenNotifications} />
  </DiscoveryHeader>
    {feed && onOpenAnnouncements && <AnnouncementActivityLink onOpen={onOpenAnnouncements} />}
    {!config.data ? <><CommunityError code={config.error} retry={() => void config.refresh()} />{config.loading && <p role="status">{t('common.loading')}</p>}</> : !config.data.enabled ? <div className="community-empty"><h1>{t('community.title')}</h1><p>{t('community.disabled')}</p><button onClick={() => void config.refresh()}>{t('common.retry')}</button></div> : <>
      {!config.data.writeEnabled || !config.data.actor.canWrite ? <p className="community-notice">{t(config.data.actor.restriction ? 'community.restricted' : 'community.readOnly')}</p> : null}
      {feed && <><div className="community-feed-header">
        <nav className="community-tabs" aria-label={t('community.sections')}>{(['following', 'discover', 'saved', 'search'] as const).map(tab => <button key={tab} data-feed={tab} aria-current={section === tab ? 'page' : undefined} onClick={() => openCommunity(tab === 'following' ? '' : tab, ['following', 'discover', 'saved', 'search'].includes(section))}>{t('community.' + tab)}</button>)}</nav>
        <CommunityMenu />
        </div>
        {['topic', 'profile', 'mine'].includes(section) && <div className="community-heading"><h1>{section === 'topic' ? topic?.name || t('community.topic') : t('community.posts')}</h1></div>}
        {section === 'search' && <SearchForm key={url.search} initial={url.searchParams.get('q') || ''} />}
        <CommunityFeed key={owner + ':' + url.pathname + url.search} scope={section === 'search' ? 'discover' : section as 'following' | 'discover' | 'saved' | 'topic' | 'profile' | 'mine'} topicId={section === 'topic' ? parts[1] : undefined} userId={section === 'profile' ? parts[1] : undefined} search={section === 'search' ? url.searchParams.get('q') || '' : undefined} onOpenPlayer={onOpenPlayer} onOpenTopic={onOpenTopic} />
      </>}
      {section === 'new' || (section === 'posts' && parts[2] === 'edit') ? <CommunityComposer key={owner + ':' + url.pathname} postId={section === 'posts' ? parts[1] : undefined} topicId={url.searchParams.get('topic') || undefined} onBack={onBack} /> : section === 'posts' && parts[1] ? <CommunityDetail key={owner + ':' + parts[1]} postId={parts[1]} anchorId={url.searchParams.get('comment') || undefined} onOpenPlayer={onOpenPlayer} onBack={onBack} /> : null}
      {(section === 'interests' || section === 'settings') && <CommunityPreferences key={owner + ':' + section} interests={section === 'interests'} />}
      {!feed && !['new', 'posts', 'interests', 'settings'].includes(section) && <CommunityError code="COMMUNITY_UNAVAILABLE" />}
    </>}
  </div></main>;
}
function SearchForm({ initial }: { initial: string }) {
  const { t } = useTranslation(); const [search, setSearch] = useState(initial);
  return <form className="community-search" onSubmit={e => { e.preventDefault(); openCommunity('search?q=' + encodeURIComponent(search.trim()), true); }}><label className="sr-only" htmlFor="community-search">{t('community.searchPlaceholder')}</label><input id="community-search" type="search" maxLength={100} value={search} onChange={e => setSearch(e.target.value)} placeholder={t('community.searchPlaceholder')} /><button className="community-search-submit" aria-label={t('community.search')}><SearchIcon size={21} /></button></form>;
}
