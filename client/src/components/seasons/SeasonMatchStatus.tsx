import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatchState } from '../../hooks/useMatchSession';
import { useAuthStore } from '../../stores/authStore';
import nakama from '../../shared/lib/nakama';
import type { SeasonMatchPublic, SeasonMatchResult } from '../../shared/types/seasons';
import { seasonNumber, seasonText } from '../../lib/seasons/presentation';
import '../../styles/seasons.css';

export function SeasonAdmissionLabel() {
  const { t } = useTranslation();
  const season = useMatchState(state => state.matchSeason);
  if (!season) return null;
  return <span className="match-season-admission">{t(season.rated ? 'season.match.rated' : 'season.match.unrated', { number: season.seasonNumber })}{!season.rated && <> · {t('season.match.' + (season.exclusionReason || 'excluded'), { defaultValue: t('season.match.excluded') })}</>}</span>;
}
function validReceipt(value: SeasonMatchResult, matchId: string, admission: string) {
  return value?.matchId === matchId && value.admissionId === admission && ['pending', 'applied', 'ineligible', 'review'].includes(value.status)
    && (value.status !== 'applied' || !value.rated || [value.oldRating, value.newRating, value.delta].every(number => typeof number === 'number' && Number.isFinite(number)));
}
/** Seasonal accounting refreshes locally, preserving the game's result object and effects. */
export function SeasonMatchResultCard({ matchId, initial, admission, onOpen }: { matchId: string | null; initial?: SeasonMatchResult | null; admission?: SeasonMatchPublic | null; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const ownerId = useAuthStore(state => state.user?.userId);
  const [matchOwnerId] = useState(ownerId);
  const [result, setResult] = useState(initial || null), [error, setError] = useState(false), [checking, setChecking] = useState(false);
  const retry = useRef(() => {});
  const contextId = initial?.admissionId || admission?.admissionId;
  useEffect(() => {
    setResult(initial || null); setError(false);
  }, [initial, contextId, ownerId, matchId]);
  useEffect(() => {
    if (!ownerId || ownerId !== matchOwnerId || !matchId || !contextId) return;
    let active = true, timer: ReturnType<typeof setTimeout> | null = null, fetching = false, queued = false, attempt = 0;
    const poll = async () => {
      if (!active || document.hidden || navigator.onLine === false) return;
      if (fetching) { queued = true; return; }
      fetching = true; setChecking(true);
      let response: SeasonMatchResult | null = null;
      try {
        const reply = await nakama.rpc<{ season: SeasonMatchResult | null }>('get_season_match_result_v2', { matchId });
        if (!active || useAuthStore.getState().user?.userId !== ownerId) return;
        if (reply.season && !validReceipt(reply.season, matchId, contextId)) throw new Error('SEASON_RESULT_UNAVAILABLE');
        response = reply.season;
        if (response) setResult(response);
        setError(false);
      } catch { if (active) setError(true); }
      finally { fetching = false; if (active) setChecking(false); }
      if (!active) return;
      if (queued) { queued = false; void poll(); return; }
      if (!response || response.status === 'pending' || response.status === 'review') {
        const delays = [1000, 2000, 4000, 8000, 15000];
        timer = setTimeout(() => { timer = null; void poll(); }, response?.status === 'review' ? 30000 : delays[Math.min(attempt++, delays.length - 1)]);
      }
    };
    const refresh = () => { if (timer) clearTimeout(timer); timer = null; void poll(); };
    retry.current = refresh;
    window.addEventListener('online', refresh); window.addEventListener('season:changed', refresh); document.addEventListener('visibilitychange', refresh);
    void poll();
    return () => { active = false; retry.current = () => {}; if (timer) clearTimeout(timer); window.removeEventListener('online', refresh); window.removeEventListener('season:changed', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [ownerId, matchOwnerId, matchId, contextId]);
  if (!contextId || !ownerId || ownerId !== matchOwnerId) return null;
  const season = result || initial || admission;
  if (!season) return null;
  const status = result?.status || (admission?.rated === false ? 'ineligible' : 'pending');
  const reason = result?.exclusionReason || admission?.exclusionReason;
  return <section className="match-season-result" aria-labelledby="match-season-result-heading" aria-live="polite" aria-atomic="true">
    <h2 id="match-season-result-heading">{t('season.number', { number: season.seasonNumber })} · <bdi dir="auto">{seasonText(season.name, i18n.language)}</bdi></h2>
    {status === 'pending' ? <p role="status">{t('season.match.pending')}</p> : status === 'review' ? <p role="status">{t('season.match.review_required')}</p> : status === 'ineligible' ? <p>{t('season.match.ineligible')}</p> : <>
      {result?.rated && result.delta != null && <p><strong>{t('season.match.applied', { delta: (result.delta >= 0 ? '+' : '') + seasonNumber(result.delta, i18n.language) })}</strong>{result.newRating != null && <> · {seasonNumber(result.newRating, i18n.language)}</>}</p>}
      {result?.qualificationCredit != null && <p>{t(result.qualificationCredit ? 'season.match.qualificationCredit' : 'season.match.noQualificationCredit')}</p>}
      {result?.qualifyingGames != null && result.distinctOpponents != null && <p>{t('season.games')}: {seasonNumber(result.qualifyingGames, i18n.language)} · {t('season.opponents')}: {seasonNumber(result.distinctOpponents, i18n.language)}</p>}
      {result?.qualified && <p>{t('season.qualificationMet')}</p>}
    </>}
    {reason && <p>{t('season.match.' + reason, { defaultValue: t('season.match.excluded') })}</p>}
    {error && <p data-feedback="notice" role="alert">{t('season.match.error')} <button type="button" className="duel-text-button" disabled={checking} onClick={() => retry.current()}>{t('common.retry')}</button></p>}
    <button type="button" className="duel-text-button" onClick={() => onOpen(season.seasonId)}>{t('season.match.open')}</button>
  </section>;
}
