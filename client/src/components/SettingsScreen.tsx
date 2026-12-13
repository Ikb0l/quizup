import { CommunityEntry } from './community/CommunityUI';
import { ProgressionPreferencesPanel } from './progression/ProgressionSurfaces';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { playSound } from '../lib/audio/SoundManager';
import { musicManager } from '../lib/audio/MusicManager';
import { triggerHaptic } from '../lib/haptics';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore, type UserSettings } from '../stores/settingsStore';
import { useAuthStore } from '../stores/authStore';
import { SUPPORTED_LANGUAGES } from '../lib/i18n';
import { DiscoveryHeader } from './discovery/DiscoveryUI';
import { PlayerPortrait, SocialDialog } from './social/SocialUI';

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="settings-section" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      <div className="settings-section__body">{children}</div>
    </section>
  );
}
function Switch({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="settings-row">
      <label htmlFor={id}>
        <strong id={id + '-label'}>{label}</strong>
        {description && <span id={id + '-hint'}>{description}</span>}
      </label>
      <input
        id={id}
        className="settings-switch"
        aria-labelledby={id + '-label'}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? id + '-hint' : undefined}
        onChange={(e) => onChange(e.target.checked)}
      />
    </div>
  );
}
function Volume({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="settings-volume">
      <label htmlFor={id}>{label}</label>
      <div>
        <input
          id={id}
          type="range"
          min={0}
          max={100}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <output htmlFor={id}>{value}%</output>
      </div>
    </div>
  );
}
export function SettingsScreen({ onBack, onOpenProfile, onOpenReports }: { onBack: () => void; onOpenProfile: () => void; onOpenReports: () => void }) {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const { settings, updateSetting, resetSettings, logout, notificationSaving, notificationError } =
    useSettingsStore();
  useEffect(() => {
    const sync = () => {
      if (!document.hidden) void useSettingsStore.getState().syncNotificationPreferences();
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  const [confirm, setConfirm] = useState<'reset' | 'logout' | null>(null);
  const [busy, setBusy] = useState(false);
  const sample = useRef<(() => void) | null>(null);
  const [previewing, setPreviewing] = useState(false);
  useEffect(() => {
    const stop = () => { sample.current?.(); sample.current = null; setPreviewing(false); };
    document.addEventListener('visibilitychange', stop);
    window.addEventListener('pagehide', stop);
    return () => {
      document.removeEventListener('visibilitychange', stop);
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [settings.musicEnabled, settings.musicVolume]);
  const telegramName = String(import.meta.env.VITE_TELEGRAM_BOT_USERNAME || '')
    .replace(/^@/, '')
    .trim();
  const toggle = (key: keyof UserSettings, label: string, description?: string, notification = false) => (
    <Switch
      key={key}
      label={t(label)}
      description={description ? t(description) : undefined}
      checked={settings[key] === true}
      disabled={notification && notificationSaving}
      onChange={(v) => updateSetting(key, v)}
    />
  );
  const scrollRef = useScreenScroll('settings');
  const name = user?.displayName || user?.username || t('profile.defaultPlayerName');
  return (
    <main ref={scrollRef} className="discovery arena social-page settings-page content-scrollable" id="settings-screen">
      <div className="discovery-wrap social-wrap">
        <DiscoveryHeader title={t('settings.title')} onBack={onBack} />
        <div className="competition-heading">
          <span className="duel-eyebrow">{t('preferences.yourExperience')}</span>
          <h1>{t('settings.title')}</h1>
          <p>{t('preferences.intro')}</p>
        </div>
        <button className="settings-profile" onClick={onOpenProfile}>
          <PlayerPortrait name={name} src={user?.photoUrl} />
          <span>
            <strong>{name}</strong>
            <small>{t('preferences.profileHint')}</small>
          </span>
        </button>
        <CommunityEntry path="settings" label="settings" />
        <div className="settings-layout">
          <Section title={t('settings.language')}>
            <div className="settings-languages" role="group" aria-label={t('settings.language')}>
              {SUPPORTED_LANGUAGES.map((language) => (
                <button
                  key={language.code}
                  aria-pressed={settings.language === language.code}
                  onClick={() => updateSetting('language', language.code)}
                >
                  <small>{language.code.toUpperCase()}</small>
                  <strong>{language.nativeName}</strong>
                </button>
              ))}
            </div>
          </Section>
          <Section title={t('settings.sound')}>
            {toggle('soundEffectsEnabled', 'settings.soundEffects')}
            {settings.soundEffectsEnabled && (
              <Volume
                label={t('preferences.effectsVolume')}
                value={settings.soundEffectsVolume}
                onChange={(v) => updateSetting('soundEffectsVolume', v)}
              />
            )}
            {toggle('musicEnabled', 'settings.music')}
            {settings.musicEnabled && (
              <Volume
                label={t('preferences.musicVolume')}
                value={settings.musicVolume}
                onChange={(v) => updateSetting('musicVolume', v)}
              />
            )}
            {toggle('hapticsEnabled', 'settings.hapticFeedback', 'settings.hapticDescription')}
            <div className="settings-samples" data-sound="off">
              {settings.soundEffectsEnabled && settings.soundEffectsVolume > 0 &&
                <button type="button" className="duel-text-button" onClick={() => playSound('topicSelect')}>{t('preferences.trySound')}</button>}
              {settings.musicEnabled && settings.musicVolume > 0 &&
                <button type="button" className="duel-text-button" aria-pressed={previewing} onClick={() => {
                  if (previewing) { sample.current?.(); return; }
                  setPreviewing(true);
                  sample.current = musicManager.preview(() => setPreviewing(false));
                }}>{t(previewing ? 'preferences.stopMusic' : 'preferences.tryMusic')}</button>}
              {settings.hapticsEnabled && typeof navigator.vibrate === 'function' &&
                <button type="button" className="duel-text-button" onClick={() => triggerHaptic('notification')}>{t('preferences.tryHaptics')}</button>}
            </div>
          </Section>
          <Section title={t('settings.gameplay')}>
            {toggle('showTimer', 'settings.showTimer', 'settings.showTimerDescription')}
            {toggle(
              'showOpponentProgress',
              'settings.showOpponentProgress',
              'settings.showOpponentProgressDescription'
            )}
            {toggle('autoQueue', 'settings.autoQueue', 'settings.autoQueueDescription')}
          </Section>
          <Section title={t('settings.display')}>
            {toggle('reducedMotion', 'settings.reducedMotion', 'settings.reducedMotionDescription')}
            {toggle('highContrast', 'settings.highContrast', 'settings.highContrastDescription')}
          </Section>
          <Section title={t('settings.notifications')}>
            {notificationError && (
              <p data-feedback="notice" role="alert" className="duel-notice">
                {t('preferences.saveError')}
              </p>
            )}
            {notificationSaving && (
              <p role="status" className="settings-status">
                {t('settings.saving')}
              </p>
            )}
            {toggle('pushNotifications', 'settings.allAlerts', 'settings.allAlertsHint', true)}
            {settings.pushNotifications && <>
              {toggle('quietHoursEnabled', 'settings.quietHours', 'settings.quietHoursHint', true)}
              {settings.quietHoursEnabled && (
                <div className="settings-quiet-hours">
                  {(['quietHoursStart', 'quietHoursEnd'] as const).map(key => (
                    <label key={key}>
                      {t('settings.' + key)}
                      <select value={settings[key]} disabled={notificationSaving}
                        onChange={event => updateSetting(key, Number(event.target.value))}>
                        {Array.from({length: 24}, (_, local) => {
                          const utc = (local + 19) % 24;
                          const other = key === 'quietHoursStart' ? 'quietHoursEnd' : 'quietHoursStart';
                          return <option key={local} value={utc} disabled={settings[other] === utc}>
                            {String(local).padStart(2, '0') + ':00'}
                          </option>;
                        })}
                      </select>
                    </label>
                  ))}
                </div>
              )}
              {toggle('matchFoundNotification', 'settings.matchFound', 'settings.matchFoundDescription', true)}
              {toggle(
                'tournamentNotification',
                'settings.tournamentAlerts',
                'settings.tournamentAlertsDescription',
                true
              )}
              {toggle(
                'friendRequestNotification',
                'settings.friendRequests',
                'settings.friendRequestsDescription',
                true
              )}
              {toggle('challengeNotification', 'settings.challenges', 'settings.challengesDescription', true)}
              {toggle(
                'categoryNotification',
                'settings.categoryAlerts',
                'settings.categoryAlertsDescription',
                true
              )}
              {toggle(
                'onlineThresholdNotification',
                'settings.onlineAlerts',
                'settings.onlineAlertsDescription',
                true
              )}
            </>}
            {telegramName && (
              <a
                className="settings-external"
                href={'https://t.me/' + encodeURIComponent(telegramName)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>
                  <strong>{t('settings.telegramConnect')}</strong>
                  <small>{t('settings.telegramConnectDescription')}</small>
                </span>
              </a>
            )}
          </Section>
          <ProgressionPreferencesPanel />
          <Section title={t('settings.account')}>
            <button className="settings-account-action" onClick={onOpenReports}>
              <span><strong>{t('reports.myReports')}</strong><small>{t('reports.settingsHint')}</small></span>
            </button>
            <button
              className="settings-account-action"
              onClick={() => setConfirm('reset')}
              disabled={notificationSaving}
            >
              <span>
                <strong>{t('settings.resetToDefault')}</strong>
                <small>{t('settings.resetDescription')}</small>
              </span>
            </button>
            <button
              className="settings-account-action settings-account-action--logout"
              onClick={() => setConfirm('logout')}
            >
              <span>
                <strong>{t('settings.logout')}</strong>
                <small>{t('settings.logoutDescription')}</small>
              </span>
            </button>
          </Section>
        </div>
        {confirm && (
          <SocialDialog
            variant="confirmation"
            title={t(confirm === 'reset' ? 'settings.resetConfirmTitle' : 'settings.logoutConfirmTitle')}
            busy={busy}
            onClose={() => setConfirm(null)}
            footer={
              <div className="social-confirm-actions">
                <button
                  className="duel-button duel-button--secondary"
                  disabled={busy}
                  onClick={() => setConfirm(null)}
                >
                  {t('common.cancel')}
                </button>
                <button
                  className="duel-button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      if (confirm === 'reset') await resetSettings();
                      else await logout();
                      setConfirm(null);
                    } catch {
                      /* Error remains visible; the user can retry. */
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {t(busy ? 'settings.saving' : confirm === 'reset' ? 'settings.reset' : 'settings.logout')}
                </button>
              </div>
            }
          >
            <p className="social-muted">
              {t(confirm === 'reset' ? 'settings.resetConfirmMessage' : 'settings.logoutConfirmMessage')}
            </p>
            {notificationError && (
              <p className="duel-notice" data-feedback="notice" role="alert">
                {t('preferences.saveError')}
              </p>
            )}
          </SocialDialog>
        )}
      </div>
    </main>
  );
}
export default SettingsScreen;
