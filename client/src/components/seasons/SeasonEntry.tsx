import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSeasonStore } from '../../stores/seasonStore';
import { useAuthStore } from '../../stores/authStore';
import { SeasonIcon, ChevronRightIcon } from '../ui/Icons';
import { openSeasonRoute, seasonQualificationHint, seasonText, seasonWasCancelled } from '../../lib/seasons/presentation';
import '../../styles/seasons.css';

/** A compact entry that uses the same owner-specific server overview as the season page. */
export function SeasonHomeEntry({ onOpen }: { onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const ownerId = useAuthStore(state => state.user?.userId);
  const overview = useSeasonStore(state => state.currentOverview);
  const setOwner = useSeasonStore(state => state.setOwner), fetch = useSeasonStore(state => state.fetchCurrentSummary);
  useEffect(() => {
    setOwner(ownerId || null); if (!ownerId) return;
    void fetch();
    const refresh = () => { if (!document.hidden && navigator.onLine !== false) void fetch(); };
    window.addEventListener('online', refresh); document.addEventListener('visibilitychange', refresh); window.addEventListener('season:changed', refresh);
    return () => { window.removeEventListener('online', refresh); document.removeEventListener('visibilitychange', refresh); window.removeEventListener('season:changed', refresh); };
  }, [ownerId, setOwner, fetch]);
  const qualification = overview?.qualification;
  const qualificationHint = seasonQualificationHint(t, (qualification?.requiredGames ?? overview?.rules?.qualification.games ?? 0) - (qualification?.games ?? 0), (qualification?.requiredOpponents ?? overview?.rules?.qualification.opponents ?? 0) - (qualification?.opponents ?? 0), i18n.language);
  const noSeason = !!overview && !overview.season;
  const goal = !overview?.season ? overview?.available ? 'season.noSeason' : 'season.unavailable' : seasonWasCancelled(overview) ? 'season.state.cancelled' : overview.admissionsPaused && overview.state === 'active' ? 'season.paused' : overview.state !== 'active' ? 'season.state.' + overview.state : qualification && qualification.eligibility !== 'eligible' ? 'season.eligibility.' + qualification.eligibility : qualification?.qualified ? 'season.qualificationMet' : 'season.qualificationHint';
  return <button type="button" className="home-lobby__action-row season-home-row" onClick={onOpen}><span className="home-lobby__action-icon" aria-hidden="true"><SeasonIcon size={32} /></span><span><strong>{overview?.season ? seasonText(overview.season.name, i18n.language) : noSeason ? t('season.noSeason') : t('season.title')}</strong><small>{overview ? noSeason ? t('season.noSeasonHint') : goal === 'season.qualificationHint' ? qualificationHint : t(goal) : t('season.title')}</small></span></button>;
}
export function SeasonProfileEntry({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  return <button type="button" className={'season-profile-link' + (compact ? ' profile-shortcut' : '')} onClick={() => openSeasonRoute(undefined, true)}>{compact && <SeasonIcon size={20} aria-hidden="true" />}<strong>{t('season.history')}</strong>{compact ? <ChevronRightIcon size={18} aria-hidden="true" /> : <small>{t('season.historyEntryHint')}</small>}</button>;
}
