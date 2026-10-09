import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useProfileStore } from '../../stores/profileStore';
import { useProgressionStore } from '../../stores/progressionStore';
import { useRankStore } from '../../stores/rankStore';
import { getPlayerHandle } from '../../lib/player-name';
import { OwnerProgressionIdentity } from '../progression/ProgressionSurfaces';
import { PlayIcon } from '../ui/Icons';
import { ProfileHero } from './ProfileHero';
import { ProfileHeroAwards } from './ProfileHeroAwards';

export interface CoverPreviewIdentity {
  name: string;
  avatar?: string;
  bio: string;
  countryCode?: string | null;
}

/** Render the real identity at its intended width, then scale the entire scene.
 * This keeps wrapping, cover cropping and the overlay identical to the profile. */
export function ProfileCoverPreview({ src = '', identity, earnedCoverId, fitHeight = false }: { src?: string; identity: CoverPreviewIdentity; earnedCoverId?: string | null; fitHeight?: boolean }) {
  const { t } = useTranslation();
  const user = useAuthStore(state => state.user);
  const profile = useProfileStore(state => state.profile?.userId === user?.userId ? state.profile : null);
  const progression = useProgressionStore();
  const snapshot = progression.ownerId === user?.userId ? progression.snapshot : null;
  const getRankByMmr = useRankStore(state => state.getRankByMmr);
  const mmr = profile?.globalStats.mmr ?? user?.profile?.mmr;
  const [device, setDevice] = useState<'phone' | 'desktop'>('phone');
  const [phoneWidth, setPhoneWidth] = useState(() => Math.min(430, Math.max(320, window.innerWidth)));
  const [layout, setLayout] = useState({ scale: 1, height: 600 });
  const frame = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement | null>(null);
  const { loadCollection } = progression;

  useEffect(() => {
    if (snapshot?.enabled && !progression.loaded.achievements) void loadCollection('achievements');
  }, [snapshot?.enabled, progression.ownerId, progression.loaded.achievements, loadCollection]);

  useEffect(() => {
    if (!frame.current || !surface.current) return;
    const update = () => {
      if (!frame.current || !surface.current) return;
      const widthScale = frame.current.clientWidth / surface.current.offsetWidth;
      // Fit the complete profile while keeping the crop controls in view.
      const scale = fitHeight ? Math.min(widthScale, Math.max(120, Math.min(420, window.innerHeight * .38)) / surface.current.offsetHeight) : widthScale;
      const height = surface.current.offsetHeight * scale;
      setLayout(previous => previous.scale === scale && previous.height === height ? previous : { scale, height });
      setPhoneWidth(Math.min(430, Math.max(320, window.innerWidth)));
    };
    const observer = new ResizeObserver(update);
    observer.observe(frame.current);
    observer.observe(surface.current);
    window.addEventListener('resize', update);
    return () => { observer.disconnect(); window.removeEventListener('resize', update); };
  }, [fitHeight]);

  return <section className="profile-cover-preview" data-fit-height={fitHeight || undefined} aria-label={t('profileCover.preview')}>
    <div className="profile-cover-preview__devices" role="group" aria-label={t('profileCover.previewSize')}>
      {(['phone', 'desktop'] as const).map(value => <button key={value} type="button" aria-pressed={device === value} onClick={() => setDevice(value)}>{t('profileCover.' + value)}</button>)}
    </div>
    <div className="profile-cover-preview__frame" ref={frame} style={{ height: layout.height }} role="img" aria-label={t('profileCover.' + device + 'Preview')}>
      <div className="profile-cover-preview__surface discovery arena profile-layout-screen" ref={node => { surface.current = node; node?.setAttribute('inert', ''); }} aria-hidden="true" style={{ width: device === 'phone' ? phoneWidth : 900, left: '50%', transform: `translateX(-50%) scale(${layout.scale})`, transformOrigin: 'top center' }}>
        <ProfileHero preview userId={user?.userId || ''} name={identity.name || t('profile.defaultPlayerName')} avatar={identity.avatar} customCoverUrl={src} earnedCoverId={earnedCoverId}
          frameId={snapshot?.enabled ? snapshot.selections.frameId : null}
          identity={snapshot?.enabled ? <OwnerProgressionIdentity showLevel={false} /> : null}
          progress={snapshot?.enabled ? snapshot.overall : undefined} awards={<ProfileHeroAwards animate={false} />}
          rank={mmr != null ? getRankByMmr(mmr) : null} mmr={mmr} handle={getPlayerHandle(user?.username, identity.name)} countryCode={identity.countryCode} bio={identity.bio}
          actions={<><span className="profile-hero__action">{t(/^Player [A-Z0-9]{5}$/.test(identity.name) ? 'profile.chooseGameName' : 'social.editProfile')}</span><span className="profile-hero__action profile-hero__action--primary"><PlayIcon size={17} />{t('social.play')}</span></>} />
      </div>
    </div>
  </section>;
}
