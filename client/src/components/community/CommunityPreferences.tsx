import { searchTopics } from '../../lib/topicSearch';
import { useAuthStore } from '../../stores/authStore';
import { createCommunityWriteRetry } from '../../lib/community-write-retry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommunityRead } from '../../hooks/useCommunity';
import { useCommunityStore, communityError } from '../../stores/communityStore';
import { useTopicFollowStore } from '../../stores/topicFollowStore';
import { CheckIcon, ChevronRightIcon, SearchIcon } from '../ui/Icons';
import { CommunityTopicArt } from './CommunityTopicArt';
import { CommunityError } from './CommunityUI';
import type { CommunityConfig, CommunityPreferences as Preferences, CommunityWriteRequest } from '../../shared/types/community';

export function CommunityPreferences({ interests = false }: { interests?: boolean }) {
  const { t } = useTranslation();
  const config = useCommunityRead<CommunityConfig>({ view: 'config' });
  const result = useCommunityRead<Preferences>({ view: 'preferences' });
  if (!config.data || !result.data) {
    const missing = !config.data ? config : result;
    return missing.error
      ? <CommunityError code={missing.error} retry={() => void missing.refresh()} />
      : <p role="status">{t('common.loading')}</p>;
  }
  return <PreferencesForm key={interests ? 'interests' : 'settings'} config={config.data} preferences={result.data} interests={interests} refresh={() => void result.refresh()} />;
}
function PreferencesForm({ config, preferences, interests, refresh }: { config: CommunityConfig; preferences: Preferences; interests: boolean; refresh: () => void }) {
  const { t } = useTranslation();
  const ownerId = useAuthStore(state => state.user?.userId);
  const [retry] = useState(createCommunityWriteRetry);
  const [failedIntent, setFailedIntent] = useState<Omit<CommunityWriteRequest, 'requestId'> | null>(null);
  const [revision, setRevision] = useState(preferences.revision);
  const stale = revision !== preferences.revision;
  const availableTopics = config.topics.filter(topic => topic.active && topic.communityEnabled && topic.followable !== false);
  const availableIds = new Set(availableTopics.map(topic => topic.id));
  const savedPublicIds = preferences.publicTopicIds.filter(id => availableIds.has(id));
  const unavailable = preferences.publicTopicIds.filter(id => !availableIds.has(id))
    .map(id => config.topics.find(topic => topic.id === id)?.name || id);
  const [selection, setSelected] = useState<string[]>(() => {
    const initial = interests && !preferences.discoverable ? preferences.followedTopicIds : savedPublicIds;
    return [...new Set(initial)].filter(id => availableIds.has(id)).slice(0, 10);
  });
  // A topic can also retire while the form is open.
  const selected = selection.filter(id => availableIds.has(id));
  const [search, setSearch] = useState('');
  const [publicInterests, setPublicInterests] = useState(preferences.discoverable);
  const interestsChanged = interests || publicInterests !== preferences.discoverable ||
    selected.length !== savedPublicIds.length || selected.some(id => !savedPublicIds.includes(id));
  const [notifications, setNotifications] = useState(preferences.notifications);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [success, setSuccess] = useState(false);
  async function write(request: Omit<CommunityWriteRequest, 'requestId'>) {
    if (busy || !ownerId) return; setBusy(true); setError(null); setSuccess(false);
    const prepared = retry.prepare(ownerId, request);
    try { const result = await useCommunityStore.getState().write(prepared); retry.complete(ownerId, prepared); setFailedIntent(null); if (request.operation === 'preferences' && result.revision !== undefined) setRevision(result.revision); await useTopicFollowStore.getState().fetch(true); setSuccess(true); }
    catch (e) { setFailedIntent(request); const code = communityError(e); setError(code); if (code === 'COMMUNITY_STALE') refresh(); } finally { setBusy(false); }
  }
  const visibleTopics = searchTopics(availableTopics, search);
  const sharing = <label className="community-switch"><span><strong>{t('community.publicInterests')}</strong><small>{t('community.sharingHint')}</small></span><input type="checkbox" checked={publicInterests} onChange={e => { setPublicInterests(e.target.checked); setSuccess(false); }} /><span className="community-switch-track" aria-hidden="true" /></label>;
  const topicPicker = <>
          <div className="community-picker-heading"><h2>{t('community.interests')}</h2><span role="status" aria-label={t('community.chooseUpToTen', { count: selected.length })}>{selected.length}<span> / 10</span></span></div>
          <label className="community-interest-search"><SearchIcon size={20} /><span className="sr-only">{t('community.searchTopics')}</span><input type="search" placeholder={t('community.searchTopics')} value={search} maxLength={100} onChange={e => setSearch(e.target.value)} /></label>
          <div className="community-interest-grid">{visibleTopics.map(topic => <label className="community-interest-option" key={topic.id}>
            <input type="checkbox" checked={selected.includes(topic.id)} disabled={!selected.includes(topic.id) && selected.length >= 10} onChange={e => { setSelected(e.target.checked ? [...selected, topic.id] : selected.filter(id => id !== topic.id)); setSuccess(false); }} />
            <CommunityTopicArt id={topic.id} name={topic.name} topicKey={topic.key} /><span className="community-interest-name">{topic.name}</span><span className="community-interest-check" aria-hidden="true">{selected.includes(topic.id) && <CheckIcon size={15} />}</span>
          </label>)}</div>
          {!visibleTopics.length && <p className="community-muted" role="status">{t('community.noTopicsFound')}</p>}
          {selected.length >= 10 && <p className="community-selection-limit">{t('community.interestLimit')}</p>}
  </>;
  return <section className="community-preferences"><header className="community-preferences-heading"><h1>{t(interests ? 'community.chooseInterests' : 'community.settings')}</h1><p>{t(interests ? 'community.interestsShortHint' : 'community.settingsShortHint')}</p></header>
    <form onSubmit={e => {
      e.preventDefault();
      void write({
        operation: 'preferences', expectedRevision: revision, notifications,
        ...(interests ? { followTopicIds: selected, onboardingComplete: true } : {}),
        // Omitting these fields leaves the existing interests untouched when
        // only notification settings change, including retired topic IDs.
        ...(interestsChanged ? { discoverable: publicInterests, publicTopicIds: publicInterests ? selected : [] } : {}),
      });
    }}>
      <fieldset disabled={busy}><legend className="sr-only">{t(interests ? 'community.interests' : 'community.settings')}</legend>
        {!interests && sharing}
        {unavailable.length > 0 && <p className="community-notice" role="status">
          {t('community.unavailableInterests', { topics: unavailable.join(', ') })}
        </p>}
        {interests ? topicPicker : publicInterests && <details className="community-shared-topics"><summary><span>{t('community.interests')}</span><small>{selected.length} / 10</small><ChevronRightIcon size={17} /></summary>{topicPicker}</details>}
        {interests && sharing}
        {!interests && <div className="community-notification-preferences"><h2>{t('community.notifications')}</h2>{(['comments', 'replies', 'moderation'] as const).map(key => <label className="community-switch" key={key}><span>{t('community.notification.' + key)}</span><input type="checkbox" checked={notifications[key]} onChange={e => { setNotifications({ ...notifications, [key]: e.target.checked }); setSuccess(false); }} /><span className="community-switch-track" aria-hidden="true" /></label>)}</div>}
        {stale && <div className="community-notice"><p>{t('community.staleDraft')}</p><button type="button" onClick={() => { setRevision(preferences.revision); setError(null); }}>{t('community.keepDraft')}</button></div>}
        <CommunityError code={error} retry={failedIntent && error === 'COMMUNITY_FAILED' ? () => void write(failedIntent) : undefined} />
        {success && <p className="community-preferences-saved" role="status"><CheckIcon size={18} />{t('community.preferencesSaved')}</p>}
        <div className="community-preferences-save"><span>{t(publicInterests ? 'community.interestsPublic' : 'community.interestsPrivate')}</span><button type="submit" className="community-primary" disabled={busy || stale}>{t(busy ? 'community.saving' : 'community.saveChanges')}</button></div>
      </fieldset>
    </form>
    {!interests && <section className="community-visibility"><h2>{t('community.manageVisibility')}</h2>{(['mutedAuthors', 'mutedTopics', 'hiddenPosts'] as const).map(kind => <details className="community-visibility-group" key={kind}><summary><span>{t('community.' + kind)}</span><small>{preferences[kind].length}</small><ChevronRightIcon size={17} /></summary>{preferences[kind].length ? preferences[kind].map(item => <div className="community-discovery-row" key={item.id}><span>{'title' in item ? item.title : item.name}</span><button disabled={busy} onClick={() => void write({ operation: kind === 'hiddenPosts' ? 'hide' : kind === 'mutedAuthors' ? 'mute_author' : 'mute_topic', targetId: item.id, ...(kind === 'mutedTopics' ? { topicId: item.id } : {}), value: false })}>{t(kind === 'hiddenPosts' ? 'community.unhide' : 'community.unmute')}</button></div>) : <p className="community-muted">{t('community.none')}</p>}</details>)}</section>}
  </section>;
}
