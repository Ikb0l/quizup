import { useState } from 'react';
import { CommunitySheet } from './CommunitySheet';
import { useTranslation } from 'react-i18next';
import { openCommunity } from '../../lib/community-navigation';
import { useCommunityStore } from '../../stores/communityStore';
import { CheckIcon, ChevronRightIcon, FeedIcon, MoreIcon, RefreshIcon, SettingsIcon } from '../ui/Icons';

export function CommunityMenu() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return <><button type="button" className="community-settings-menu" aria-label={t('community.more')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><MoreIcon size={23} /></button>
    {open && <CommunityMenuSheet onClose={() => setOpen(false)} />}
  </>;
}
function CommunityMenuSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const destinations = [
    { path: 'interests', label: 'interests', icon: <CheckIcon size={23} /> },
    { path: 'mine', label: 'myPosts', icon: <FeedIcon size={23} /> },
    { path: 'settings', label: 'settings', icon: <SettingsIcon size={23} /> },
  ];
  return <CommunitySheet title={t('community.yourCommunity')} onClose={onClose}>
      <nav aria-label={t('community.yourCommunity')}>{destinations.map(item => <button type="button" key={item.path} onClick={() => { onClose(); openCommunity(item.path); }}><span className="community-sheet-icon">{item.icon}</span><span>{t('community.' + item.label)}</span><ChevronRightIcon size={18} /></button>)}</nav>
      <button type="button" className="community-sheet-refresh" onClick={() => { useCommunityStore.getState().invalidate(); onClose(); }}><RefreshIcon size={20} /><span>{t('community.refresh')}</span></button>
  </CommunitySheet>;
}
