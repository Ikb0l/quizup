import { playerHandleLabel, playerSearchTerm } from '../../lib/player-name';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFriendsStore } from '../../stores/friendsStore';
import { openMessages } from '../../lib/chat-navigation';
import { PlayerPortrait, SocialDialog } from '../social/SocialUI';
import { SearchIcon } from '../ui/Icons';

export function NewConversationDialog({ onClose, onFindFriends }: { onClose: () => void; onFindFriends: () => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const { friends, isLoading, error, fetchFriends } = useFriendsStore();
  useEffect(() => { void fetchFriends(); }, [fetchFriends]);
  const term = playerSearchTerm(query);
  const shown = friends.filter(friend => (friend.displayName + ' ' + friend.username).toLocaleLowerCase().includes(term));
  return <SocialDialog title={t('chat.newConversation')} onClose={onClose}>
    <div className="chat-new"><label className="chat-search"><SearchIcon size={19} /><input value={query} onChange={event => setQuery(event.target.value)}
      placeholder={t('chat.searchFriends')} aria-label={t('chat.searchFriends')} /></label>
      <p className="chat-new__hint">{t('chat.friendsOnly')}</p>
      {error && <p data-feedback="notice" role="alert">{t('chat.friendsFailed')} <button className="duel-text-button" onClick={() => void fetchFriends()}>{t('common.retry')}</button></p>}
      {isLoading ? <p role="status">{t('common.loading')}</p> : <ul>{shown.map(friend => <li key={friend.id}>
        <button className="chat-new__friend" onClick={() => { onClose(); openMessages(friend.id); }}>
          <PlayerPortrait name={friend.displayName} src={friend.avatarUrl} /><span><strong>{friend.displayName}</strong><small>{playerHandleLabel(friend.username, friend.displayName)}</small></span>
        </button>
      </li>)}</ul>}
      {!isLoading && !shown.length && <p className="chat-status">{t(query ? 'chat.noSearchResults' : 'chat.noFriends')}</p>}
      <button className="duel-text-button" onClick={() => { onClose(); onFindFriends(); }}>{t('chat.findFriends')}</button>
    </div>
  </SocialDialog>;
}
