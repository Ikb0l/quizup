import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useFriendsStore } from '../stores/friendsStore';
import type { Category } from '../shared/types/game';
import { playerErrorText } from '../lib/player-feedback';
import { PlayerPortrait } from './social/SocialUI';
import { PlayerChallenge } from './social/PlayerChallenge';
import { PlaySearch } from './PlayTopicList';
import { PlayTopicArtwork } from './PlayTopicArtwork';
import { ChevronRightIcon, SearchIcon } from './ui/Icons';

export function PlayFriends({ topic, onFind, onSent }: {
  topic: Category; onFind: () => void; onSent: (savedId?: string) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState('');
  const { friends, loading, error, refresh } = useFriendsStore(useShallow(s => ({
    friends: s.friends, loading: s.isLoading, error: s.error, refresh: s.fetchFriends,
  })));
  useEffect(() => { void refresh(); }, [refresh]);
  const friend = friends.find(item => item.id === target);
  const query = search.trim().replace(/^@/, '').toLowerCase();
  const visible = friends.filter(f => !query || [f.displayName, f.username].some(value => value?.toLowerCase().includes(query)));
  const showFind = !loading && visible.length === 0;
  return <section className="play-friends">
    <div className="play-friends__topic">
      <PlayTopicArtwork topic={topic} />
      <div>
        <h2>{topic.name}</h2>
        {showFind && !friends.length && !error && <p role="status">{t('playPicker.addFriendHint')}</p>}
      </div>
    </div>
    {friends.length > 0 && <PlaySearch label={t('social.searchFriends')} value={search} onChange={setSearch} />}
    {visible.map(f => <button key={f.id} type="button" className="play-friend" onClick={() => setTarget(f.id)}>
      <PlayerPortrait name={f.displayName} src={f.avatarUrl} />
      <span className="play-row__copy"><strong>{f.displayName}</strong><small>@{f.username}</small></span>
      <small data-online={f.online || undefined}>{t(f.online ? 'social.online' : 'social.offline')}</small>
      <ChevronRightIcon size={16} />
    </button>)}
    {loading && !visible.length && <p className="play-picker__notice" role="status">{t('social.loading')}</p>}
    {showFind && friends.length > 0 && <p className="play-picker__notice" role="status">{t('playPicker.noMatchingFriends')}</p>}
    {showFind && !friends.length && error && <div className="play-picker__notice" role="alert">
      {playerErrorText(t, error, 'friends')}
      <button type="button" className="play-link" onClick={() => void refresh()}>{t('common.retry')}</button>
    </div>}
    {showFind && <button type="button" className="play-picker__start" onClick={onFind}>
      <SearchIcon size={21} />{t('playPicker.findPlayer')}
    </button>}
    {friend && <PlayerChallenge player={friend} topic={topic} onClose={() => setTarget('')} onSent={onSent} />}
  </section>;
}
