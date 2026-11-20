import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../../stores/authStore';
import { useChampionshipHonorsStore } from '../../stores/championshipStore';
import { openSeasonRoute, seasonText } from '../../lib/seasons/presentation';
import { ChampionshipMedal } from './ChampionshipView';
import '../../styles/seasons.css';

export function ChampionshipProfileHonors() {
  const { t, i18n } = useTranslation(), ownerId = useAuthStore(state => state.user?.userId || null);
  const state = useChampionshipHonorsStore(), { setOwner, fetch } = state;
  useEffect(() => {
    setOwner(ownerId); if (!ownerId) return;
    void fetch();
    const refresh = () => { if (!document.hidden && navigator.onLine !== false) void fetch(); };
    window.addEventListener('season:changed', refresh); window.addEventListener('online', refresh);
    return () => { window.removeEventListener('season:changed', refresh); window.removeEventListener('online', refresh); };
  }, [ownerId, setOwner, fetch]);
  if (state.ownerId !== ownerId || !ownerId) return null;
  if (!state.page?.honors.length && !state.error) return null;
  return <section className="championship-profile-honors" aria-labelledby="championship-profile-title">
    <h2 id="championship-profile-title">{t('championship.honors')}</h2>
    {state.error && <p data-feedback="notice" role="alert">{t('championship.honorsError')} <button type="button" className="duel-text-button" onClick={() => void fetch()}>{t('common.retry')}</button></p>}
    <div className="championship-profile-honors__grid">{state.page?.honors.map(honor => <button type="button" data-honor={honor.kind} key={honor.championshipId + ':' + honor.kind} aria-label={t('championship.medal.' + honor.kind) + ' · ' + t('season.number', { number: honor.seasonNumber }) + ' · ' + seasonText(honor.eventTitle, i18n.language)} onClick={() => openSeasonRoute(honor.seasonId, false, 'championship')}>
      <ChampionshipMedal kind={honor.kind} /><strong>{t('championship.medal.' + honor.kind)}</strong><span>{t('season.number', { number: honor.seasonNumber })}</span>
    </button>)}</div>
    {state.page?.nextCursor && <button type="button" className="duel-text-button" disabled={state.loading} onClick={() => void fetch(true)}>{t(state.loading ? 'season.loading' : 'championship.moreHonors')}</button>}
  </section>;
}
