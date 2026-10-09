import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useChampionshipStore } from '../../stores/championshipStore';
import { seasonDate, seasonNumber, seasonText } from '../../lib/seasons/presentation';
import type { ChampionshipHonorKind, ChampionshipOverview } from '../../shared/types/championship';
import { PlayerPortrait, SocialDialog, SocialEmpty } from '../social/SocialUI';
import { CalendarIcon, ChevronRightIcon, SeasonIcon } from '../ui/Icons';

const honorKinds: ChampionshipHonorKind[] = ['qualifier', 'finalist', 'champion'];
export function ChampionshipMedal({ kind }: { kind: ChampionshipHonorKind }) {
  const [failed, setFailed] = useState(false);
  return <span className={'championship-medal is-' + kind} aria-hidden="true">{failed ? <SeasonIcon size={64} /> : <img src={'/assets/championship/' + kind + '.webp'} width="96" height="96" alt="" onError={() => setFailed(true)} />}</span>;
}
export function ChampionshipTeaser({ onOpen, seasonEnded }: { onOpen: () => void; seasonEnded?: boolean }) {
  const { t, i18n } = useTranslation(), data = useChampionshipStore(state => state.overview);
  if (!data?.available || !data.config) return null;
  const own = data.own, key = data.state === 'cancelled' ? 'cancelled' : !own && data.cutoff?.selection === 'frozen' ? 'not_invited' : !own && seasonEnded ? 'awaiting_qualification' : own?.invitation || 'none';
  return <button type="button" className="season-finals-entry" onClick={onOpen}>
    <ChampionshipMedal kind={own?.honors.some(honor => honor.kind === 'champion') ? 'champion' : 'qualifier'} />
    <span><small>{t(data.config?.delivery === 'online' ? 'championship.online.title' : 'championship.liveFinals')}</small><strong>{seasonText(data.config.title, i18n.language) || t('championship.title')}</strong><span>{t('championship.invitation.' + key)}</span><small>{t('championship.places', { count: data.config.capacity })}</small></span><ChevronRightIcon size={20} />
  </button>;
}
export function ChampionshipView({ online, onOpenPlayer, seasonEnded, onOpenTournament }: { onOpenTournament?: (id: string) => void; online: boolean; onOpenPlayer: (id: string) => void; seasonEnded?: boolean }) {
  const { t, i18n } = useTranslation(), language = i18n.language;
  const state = useChampionshipStore(), data = state.overview, config = data?.config;
  const [declineOpen, setDeclineOpen] = useState(false);
  const retry = () => void state.fetch();
  const date = (value: number | null | undefined) => seasonDate(value, language, config?.timezone);
  if (!data) return <div className="championship-empty">{state.error ? <SocialEmpty title={t('championship.loadError')} description={t('championship.loadErrorHint')} action={t('common.retry')} onAction={retry} /> : <p role="status">{t('championship.loading')}</p>}</div>;
  if (!data.available || !config) return <SocialEmpty title={t('championship.notPublished')} />;
  const own = data.own, cutoff = data.cutoff, cancelled = data.state === 'cancelled';
  const responsePending = !!state.responding, uncertain = state.responseError && !!state.pendingOperation;
  const invitation = cancelled ? 'cancelled' : !own && data.cutoff?.selection === 'frozen' ? 'not_invited' : !own && seasonEnded ? 'awaiting_qualification' : own?.invitation || 'none';
  const earnedMedal = honorKinds.slice().reverse().find(kind => own?.honors.some(honor => honor.kind === kind));
  const statusTone = ['accepted', 'checked_in'].includes(invitation) ? 'success' : ['invited'].includes(invitation) ? 'invited' : 'neutral';
  const steps = ['learn', 'qualify', 'attend', 'honors'];
  const stepIndex = data.state === 'completed' ? 3 : data.state === 'check_in' || own?.invitation === 'accepted' ? 2 : cutoff?.selection === 'frozen' ? 1 : 0;
  return <div className="championship-view">
    {state.error && <p className="season-notice" role="alert">{t('championship.refreshError')} <button type="button" className="duel-text-button" onClick={retry}>{t('common.retry')}</button></p>}
    <div className="season-section-heading"><div><span className="season-kicker">{t(data.config?.delivery === 'online' ? 'championship.online.title' : 'championship.liveFinals')}</span><h2>{seasonText(config.title, language) || t('championship.title')}</h2></div><button type="button" className="duel-text-button" disabled={state.loading} onClick={retry}>{t(state.loading ? 'season.refreshing' : 'season.refresh')}</button></div>
    <ol className="championship-steps" aria-label={t('championship.journey')}>{steps.map((step, index) => <li key={step} className={index <= stepIndex ? 'is-current' : ''} aria-current={index === stepIndex ? 'step' : undefined}><span>{index + 1}</span><strong>{t(config.delivery === 'online' && step === 'attend' ? 'championship.online.play' : 'championship.steps.' + step)}</strong></li>)}</ol>
    {cutoff?.sourceChanged && <p className="season-notice" role="status">{t('championship.sourceChanged')}</p>}
    {state.responseChanged && <p className="season-notice" role="alert">{t('championship.responseChanged')}</p>}
    <section className={'championship-status is-' + statusTone} aria-labelledby="championship-status-title">
      {earnedMedal && !cancelled && !cutoff?.sourceChanged && <div className="championship-status__seal"><ChampionshipMedal kind={earnedMedal} /></div>}
      <span className="season-kicker">{t('championship.yourStatus')}</span>
      <h3 id="championship-status-title">{t('championship.invitation.' + invitation)}</h3>
      <p>{t(config.delivery === 'online' && ['accepted','checked_in','invited','review_pending'].includes(invitation) ? 'championship.online.invitationHint.' + invitation : 'championship.invitationHint.' + invitation)}</p>
      {own?.qualificationOrder && <p className="championship-order">{t(cutoff?.selection === 'frozen' ? 'championship.officialOrder' : 'championship.provisionalOrder', { number: seasonNumber(own.qualificationOrder, language) })}</p>}
      {invitation === 'waitlisted' && own?.waitlistPosition != null && <strong>{t('championship.waitlistPosition', { number: seasonNumber(own.waitlistPosition, language) })}</strong>}
      {(data.capabilities.accept || data.capabilities.decline || responsePending || uncertain) && !cancelled && !cutoff?.sourceChanged && <>
        {(invitation === 'invited' || state.responding === 'accept' || state.pendingOperation?.response === 'accept') && <p className="championship-rsvp-date">{t('championship.respondBy', { date: date(config.rsvpDeadlineMs) })}</p>}
        {uncertain ? <p className="season-notice" role="alert">{t('championship.responseError')}<button type="button" className="duel-text-button" disabled={responsePending || !online} onClick={() => state.pendingOperation && void state.respond(state.pendingOperation.response)}>{t('championship.retryResponse')}</button></p> : <div className="championship-actions">
          {data.capabilities.accept && <button type="button" className="duel-button" disabled={responsePending || !online} onClick={() => void state.respond('accept')}>{t(state.responding === 'accept' ? 'championship.saving' : 'championship.accept')}</button>}
          {data.capabilities.decline && <button type="button" className="duel-button duel-button--secondary" disabled={responsePending || !online} onClick={() => setDeclineOpen(true)}>{t(state.responding === 'decline' ? 'championship.saving' : 'championship.decline')}</button>}
        </div>}
        {responsePending && <p role="status" className="season-muted">{t('championship.saving')}</p>}
      </>}
    </section>
    {data.online && <OnlineChampionshipPanel data={data} onOpen={onOpenTournament}/>}
    {cutoff && <section className="championship-section" aria-labelledby="championship-cutoff-title"><div className="season-section-heading"><h3 id="championship-cutoff-title">{t('championship.qualification')}</h3><span className={'championship-badge' + (cutoff.selection === 'frozen' ? ' is-confirmed' : '')}>{t('championship.' + cutoff.selection)}</span></div>
      <dl className="championship-cutoff"><div><dt>{t('championship.eventPlaces')}</dt><dd>{seasonNumber(cutoff.capacity, language)}</dd></div><div><dt>{t('championship.candidates')}</dt><dd>{seasonNumber(cutoff.candidateCount, language)}</dd></div><div><dt>{t('championship.cutoffRating')}</dt><dd>{cutoff.cutoffRating == null ? '—' : seasonNumber(cutoff.cutoffRating, language)}</dd></div></dl>
      <details className="championship-details"><summary>{t('championship.tieRule')}</summary><p>{t(cutoff.selection === 'frozen' ? 'championship.frozenHint' : 'championship.provisionalHint')}</p>{cutoff.frozenAtMs != null && <p>{t('championship.frozenAt', { date: date(cutoff.frozenAtMs), revision: cutoff.outcomeRevision ?? '—' })}</p>}<p>{t('championship.tieRuleHint')}</p><p>{t('championship.cutoffTies', { count: cutoff.tiedAtCutoff })}</p><p>{t('championship.sharedPlaceHint')}</p></details>
    </section>}
    <section className="championship-section" aria-labelledby="championship-event-title"><h3 id="championship-event-title">{t('championship.eventDetails')}</h3><dl className="championship-event">
      <div><dt><CalendarIcon size={19} />{t('championship.when')}</dt><dd>{date(config.eventStartsAtMs)}{config.eventEndsAtMs && <><br />{t('championship.eventEnds', { date: date(config.eventEndsAtMs) })}</>}<small>{config.timezone}</small></dd></div>
      <div><dt>{t(config.delivery === 'online' ? 'championship.online.location' : 'championship.where')}</dt><dd>{config.delivery === 'online' ? t('championship.online.inApp') : <><bdi dir="auto">{seasonText(config.venue, language) || t('championship.detailsPending')}</bdi>{seasonText(config.address, language) && <small><bdi dir="auto">{seasonText(config.address, language)}</bdi></small>}</>}</dd></div>
    </dl>{(seasonText(config.rules, language) || seasonText(config.attendanceInstructions, language) || seasonText(config.description, language)) && <details className="championship-details"><summary>{t('championship.eventRules')}</summary>{seasonText(config.description, language) && <p>{seasonText(config.description, language)}</p>}{seasonText(config.attendanceInstructions, language) && <><h4>{t('championship.attendance')}</h4><p className="championship-preserve-lines">{seasonText(config.attendanceInstructions, language)}</p></>}{seasonText(config.rules, language) && <p className="championship-preserve-lines">{seasonText(config.rules, language)}</p>}</details>}</section>
    <section className="championship-section" aria-labelledby="championship-honors-title"><h3 id="championship-honors-title">{t('championship.honors')}</h3><div className="championship-honors">{honorKinds.map(kind => { const honor = own?.honors.find(value => value.kind === kind); return <article key={kind} data-honor={kind} className={honor ? 'is-earned' : ''}><ChampionshipMedal kind={kind} /><h4>{t('championship.medal.' + kind)}</h4><strong>{t(honor ? 'championship.earned' : 'championship.notEarned')}</strong></article>; })}</div><details className="championship-details"><summary>{t('championship.honorDetails')}</summary><p>{t('championship.honorsHint')}</p>{honorKinds.map(kind => <p key={kind}><strong>{t('championship.medal.' + kind)}: </strong>{t('championship.medalHint.' + kind)}</p>)}</details></section>
    {!!config.prizes.length && <section className="championship-section"><h3>{t('championship.prizes')}</h3><ul className="championship-prizes">{config.prizes.map(prize => <li key={prize.id}><strong>{seasonText(prize.name, language)}</strong><span>{t('championship.prizePlaces', { count: prize.maximumPlace })}</span><p>{seasonText(prize.description, language)}</p></li>)}</ul></section>}
    <section className="championship-section" aria-labelledby="championship-results-title"><div className="season-section-heading"><h3 id="championship-results-title">{t('championship.results')}</h3>{data.resultsPublishedAtMs != null && <button type="button" className="duel-text-button" disabled={state.resultsLoading} onClick={() => void state.fetchResults()}>{t(state.resultsLoading ? 'season.refreshing' : 'season.refresh')}</button>}</div>
      {data.resultsPublishedAtMs == null ? <p className="season-muted">{t(cancelled ? 'championship.cancelledResults' : 'championship.resultsPending')}</p> : <>
        <p className="season-muted">{t('championship.resultsPublished', { date: date(data.resultsPublishedAtMs) })}</p>
        {(state.resultsError || state.resultsChanged) && <p className="season-notice" role="alert">{t(state.resultsChanged ? 'championship.resultsChanged' : 'championship.resultsError')} <button type="button" className="duel-text-button" onClick={() => void state.fetchResults()}>{t('common.retry')}</button></p>}
        {!state.results && state.resultsLoading && <p role="status">{t('championship.loading')}</p>}
        {state.results?.results.map(row => <button type="button" className={'season-standing' + (row.userId === own?.userId ? ' is-self' : '')} key={row.userId} onClick={() => onOpenPlayer(row.userId)}><span className="season-standing__place">{seasonNumber(row.place, language)}</span><PlayerPortrait name={row.displayName} src={row.avatarUrl} /><span className="season-standing__name"><bdi dir="auto">{row.displayName}</bdi>{row.note && <small>{row.note}</small>}</span>{row.honors.some(honor => honor.kind === 'champion') && <span className="championship-result-medal"><ChampionshipMedal kind="champion" /><span className="sr-only">{t('championship.medal.champion')}</span></span>}</button>)}
        {state.results && !state.results.results.length && <p className="season-muted">{t('championship.emptyResults')}</p>}
        {state.results?.nextCursor && !state.resultsChanged && <button type="button" className="duel-button duel-button--secondary" disabled={state.resultsLoading} onClick={() => void state.fetchResults(true)}>{t(state.resultsLoading ? 'season.loading' : 'season.more')}</button>}
      </>}
    </section>
    {declineOpen && <SocialDialog title={t('championship.declineTitle')} onClose={() => setDeclineOpen(false)}><p>{t('championship.declineHint')}</p><div className="championship-actions"><button type="button" className="duel-button duel-button--secondary" onClick={() => setDeclineOpen(false)}>{t('championship.keepInvitation')}</button><button type="button" className="duel-button" disabled={responsePending || !online} onClick={() => { setDeclineOpen(false); void state.respond('decline'); }}>{t('championship.confirmDecline')}</button></div></SocialDialog>}
  </div>;
}

function OnlineChampionshipPanel({ data, onOpen }: { data: ChampionshipOverview; onOpen?: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const [clock, setClock] = useState(() => { const now = Date.now(); return { server: data.serverNowMs, received: now, now }; });
  useEffect(() => {
    const received = Date.now();
    const tick = () => setClock({ server: data.serverNowMs, received, now: Date.now() });
    const interval = window.setInterval(tick, 1000);
    return () => window.clearInterval(interval);
  }, [data.serverNowMs]);
  const o = data.online!, config = data.config!, settings = config.online!;
  const remaining = Math.max(0, Math.ceil((config.eventStartsAtMs - clock.server - (clock.now - clock.received)) / 1000));
  const days = Math.floor(remaining / 86400), hours = Math.floor(remaining % 86400 / 3600), minutes = Math.floor(remaining % 3600 / 60);
  const accepted = ['accepted','checked_in'].includes(data.own?.invitation || '');
  return <section className="championship-online" aria-labelledby="online-final-heading">
    <span className="season-kicker">{t('championship.online.title')}</span><h3 id="online-final-heading">{t('championship.online.stages.' + o.status)}</h3>
    <p>{t('championship.online.confirmed', { count: o.entrants, minimum: o.minimumEntrants })}</p>
    {remaining > 0 && !['completed','cancelled'].includes(o.status) && <p className="championship-countdown">{t('championship.online.startsIn', { days, hours, minutes })}</p>}
    {o.status === 'results_pending' && <p className="season-muted">{t('championship.online.results_pending')}</p>}
    {o.reason && <p className="season-notice" role="status">{t('championship.online.reasons.' + o.reason)}</p>}
    {o.tournamentId && onOpen && <button type="button" className="duel-button" onClick={() => onOpen(o.tournamentId!)}>{t(accepted ? 'championship.online.openTournament' : 'championship.online.viewBracket')}<ChevronRightIcon size={18}/></button>}
    {accepted && ['scheduled','awaiting_start','playing'].includes(o.status) && <p className="season-muted">{t('championship.online.stayReady')}</p>}
    <details className="championship-details"><summary>{t('championship.online.rules')}</summary>
      <p>{t('championship.online.' + settings.format)} · {t('championship.online.pacing', { count: settings.questionCount, seconds: settings.timePerQuestionMs / 1000 })}</p>
      <p>{t('championship.online.series', { early: settings.earlyBestOf, semi: settings.semifinalBestOf, final: settings.finalBestOf })}</p>
      <p>{t('championship.online.' + settings.startMode)} {t('championship.online.results_' + settings.resultsMode)}</p>
      {settings.operationsPolicy && <>
        <p>{t('championship.online.schedule_' + settings.operationsPolicy.mode, { start: settings.operationsPolicy.dayStart, end: settings.operationsPolicy.dayEnd, timezone: config.timezone, minutes: settings.operationsPolicy.windowMinutes })}</p>
        <p>{t('championship.online.appeals', { minutes: settings.operationsPolicy.appealMinutes })}</p>
        {settings.operationsPolicy.checkinMinutes > 0 && <p>{t('championship.online.dailyCheckin', { minutes: settings.operationsPolicy.checkinMinutes })}</p>}
        <p>{t('championship.online.permanentResults')}</p>
      </>}
      <p>{t('championship.online.fairness')}</p><p>{t('championship.online.scheduledAt', { date: seasonDate(config.eventStartsAtMs, i18n.language, config.timezone) })}</p>
    </details>
  </section>;
}
