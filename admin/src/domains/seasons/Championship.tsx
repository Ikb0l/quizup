import { getErrorMessage } from '../../lib/errors';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { createDefaultOnlineChampionshipSettings } from '../../../../server/src/shared/championship';
import { OnlineFinalSettings, OnlineFinalSummary, OnlineFinalStatus, ChampionshipCapacity } from './OnlineFinal';
import Modal from '../../components/Modal';
import { useRBAC } from '../../hooks/useRBAC';
import type { SeasonAdminDetail } from './contracts';
import type { ChampionshipAdminDetail, ChampionshipCandidate, ChampionshipConfig, ChampionshipFulfillment, ChampionshipOperation, ChampionshipResultInput, ChampionshipReview } from './championshipContracts';
import {
  useChampionship, useChampionshipCandidates, useChampionshipResults, useChampionshipFinishers,
  useChampionshipFulfillments, useChampionshipAudit, useChampionshipMutation,
  saveChampionship, operateChampionship, reviewChampionshipCandidate,
  checkInChampionshipCandidate, recordChampionshipFulfillment,
} from './championshipApi';
import {
  championshipStateLabels, championshipOperationLabels, championshipOperationDescriptions,
  defaultEventConfig, eventConfigIssues, CHAMPIONSHIP_TIE_COPY,
} from './championshipPresentation';
import { LocalDateField } from './LocalDateField';
import { toZonedDateInput, fromZonedDateInput } from './dates';
import { Button, Input, Select, Textarea, Section, Field, ErrorNotice, Timestamp, Status, Empty, JsonEvidence } from './components';
import { Pagination } from './Operations';
import './championship.css';

type View = 'details' | 'candidates' | 'results' | 'prizes' | 'activity';
const views: { id: View; label: string }[] = [
  { id: 'details', label: 'Event details' }, { id: 'candidates', label: 'Qualification' },
  { id: 'results', label: 'Final results' }, { id: 'prizes', label: 'Prize delivery' },
  { id: 'activity', label: 'Activity' },
];

export function ChampionshipWorkspace({ season }: { season: SeasonAdminDetail }) {
  const { can } = useRBAC();
  const query = useChampionship(season.season.id, can('seasons.view'));
  const [view, setView] = useState<View>('details');
  return <div className="championship-workspace">
    <div className="championship-heading">
      <div><span className="season-eyebrow">Season championship</span><h2>From the season to the final</h2><p>Configure qualification, run the final and celebrate the results.</p></div>
      <Button variant="secondary" loading={query.isFetching} onClick={() => void query.refetch()}>Refresh finals</Button>
    </div>
    <ErrorNotice error={query.error}/>
    {query.error && query.data && <p className="season-muted">Showing the last loaded event. Refresh before making changes.</p>}
    {query.isLoading && <div className="championship-loading" role="status">Loading championship…</div>}
    {query.data && <>
      {query.data.config && <EventStatus detail={query.data}/>}
      {query.data.cutoff?.sourceChanged && !['completed', 'cancelled'].includes(query.data.state || '') && <div className="season-notice season-notice--error" data-feedback="notice" role="alert">The online season was corrected after this qualification list was frozen. Invitations, attendance changes and final results are paused. Review the correction. If the tournament is complete, you can publish its recorded results using the frozen qualification list, or cancel the championship.</div>}
      {query.data.config && <nav className="championship-tabs" aria-label="Championship sections">{views.map(item => <button key={item.id} aria-current={view === item.id ? 'page' : undefined} onClick={() => setView(item.id)}>{item.label}</button>)}</nav>}
      {(!query.data.config || view === 'details') && (query.data.state === 'draft' || !query.data.config
        ? <EventSetup key={query.data.championshipId || 'new'} detail={query.data} season={season}/>
        : <EventDetails detail={query.data} season={season} onView={setView}/>)}
      {query.data.config && view === 'candidates' && <Candidates key={season.season.id} detail={query.data}/>}
      {query.data.config && view === 'results' && <Results key={season.season.id} detail={query.data}/>}
      {query.data.config && view === 'prizes' && <PrizeDelivery key={season.season.id} detail={query.data}/>}
      {query.data.config && view === 'activity' && <EventAudit seasonId={season.season.id}/>}
    </>}
  </div>;
}

function EventStatus({ detail }: { detail: ChampionshipAdminDetail }) {
  const current = ['draft', 'published', 'inviting', 'check_in', 'completed'].indexOf(detail.state || 'draft');
  return <div className="championship-status">
    <div className="championship-status__line"><Status value={detail.state || 'draft'} label={detail.online && detail.state === 'check_in' ? 'Online tournament' : championshipStateLabels[detail.state || 'draft']}/><strong>{detail.config?.title.en}</strong><span>{detail.config?.capacity} tournament places</span></div>
    <ol className="championship-steps" aria-label="Championship progress">{['Set up', 'Qualify online', 'Invite students', 'Play the final', 'Celebrate'].map((label, i) => <li key={label} className={detail.state !== 'cancelled' && i <= current ? 'is-reached' : ''} aria-current={detail.state !== 'cancelled' && i === current ? 'step' : undefined}><span>{i < current && detail.state !== 'cancelled' ? '✓' : i + 1}</span>{label}</li>)}</ol>
    {detail.state === 'cancelled' && <p className="season-notice">This championship has been cancelled.</p>}
  </div>;
}

type LocalizedKey = 'title' | 'description' | 'venue' | 'address' | 'attendanceInstructions' | 'rules';
function EventSetup({ detail, season }: { detail: ChampionshipAdminDetail; season: SeasonAdminDetail }) {
  const { can } = useRBAC();
  const [config, setConfig] = useState(() => structuredClone(detail.config || defaultEventConfig(season)));
  const [saved, setSaved] = useState<ChampionshipConfig | null>(detail.config);
  const [revision, setRevision] = useState(detail.revision);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [publishOpen, setPublishOpen] = useState(false);
  const save = useChampionshipMutation(saveChampionship);
  const operation = useChampionshipMutation(operateChampionship);
  const issues = eventConfigIssues(config, season);
  const saveIssues = eventConfigIssues(config, season, false);
  const dirty = !saved || JSON.stringify(saved) !== JSON.stringify(config);
  const stale = detail.revision > revision;
  const seasonPublished = season.season.state !== 'draft';
  const disabled = !can('seasons.edit_drafts') || save.isPending || operation.isPending;
  function patch(values: Partial<ChampionshipConfig>) { setConfig(current => {
    const next = { ...current, ...values };
    if (next.online?.operationsPolicy) next.online = { ...next.online, operationsPolicy: { ...next.online.operationsPolicy, timezone: next.timezone } };
    return next;
  }); setNotice(''); }
  function localized(key: LocalizedKey, label: string, multiline = false, maxLength = 2000) {
    return <div className="season-fields">{(['en', 'uz'] as const).map(locale => <Field key={locale} label={`${label} (${locale.toUpperCase()})`}>
      {multiline ? <Textarea rows={3} maxLength={maxLength} value={config[key][locale]} onChange={e => patch({ [key]: { ...config[key], [locale]: e.target.value } })}/>
        : <Input maxLength={maxLength} value={config[key][locale]} onChange={e => patch({ [key]: { ...config[key], [locale]: e.target.value } })}/>}
    </Field>)}</div>;
  }
  async function persist() {
    const response = await save.mutateAsync({ seasonId: season.season.id, expectedRevision: revision, config, reason: reason.trim() });
    setRevision(response.revision); setSaved(response.config); setConfig(response.config || config); setReason('');
    setNotice('Event draft saved. Review the details before publishing them to students.');
  }
  return <>
    {!detail.config && <div className="championship-introduction"><img src="/assets/championship/qualifier.webp" alt="" width="80" height="80"/><div><h3>A clear destination for this season</h3><p>Create an online final with automatic invitations, an ordered reserve list and a seeded bracket. Choose the size and how much the organizer controls.</p><p>Students can still earn the season’s participation cosmetics outside the tournament cutoff.</p></div></div>}
    {!can('seasons.edit_drafts') && <p className="season-notice">Event setup requires season draft editing permission.</p>}
    {stale && <div className="season-notice">A newer event revision is available. Your input has been preserved. Reload the event before saving again.</div>}
    <div className="championship-setup">
    <fieldset disabled={disabled} className="championship-setup">
      <Section title="1. Competition identity" subtitle="Use the same topic and season identity that students already recognize.">
        <Field label="Event format"><Select value={config.delivery || 'in_person'} onChange={e => { const delivery = e.target.value as 'online' | 'in_person'; const { online: previous, ...base } = config; patch(delivery === 'online' ? { ...base, delivery, capacity: Math.min(128, Math.max(2, config.capacity)), online: previous || createDefaultOnlineChampionshipSettings(Math.min(128, Math.max(2, config.capacity)), config.timezone) } : { ...base, delivery, online: undefined }); }}><option value="online">Online tournament</option><option value="in_person">In-person event</option></Select></Field>
        {localized('title' , 'Event title', false, 100)}{localized('description', 'Event description', true)}
        {config.delivery === 'online' ? <ChampionshipCapacity config={config} onChange={patch}/> : <Field label="Tournament places"><Input type="number" min={1} max={1000} value={config.capacity} onChange={e => patch({ capacity: Number(e.target.value) })}/></Field>}
        <p className="season-muted">Qualification season: {season.rules.topics.map(t => t.label.en).join(', ')}</p>
      </Section>
      {config.delivery === 'online' && config.online && <OnlineFinalSettings config={config} onChange={patch}/>}
      <Section title="2. Schedule and attendance" subtitle={`Dates are entered in ${config.timezone} and displayed to students in their selected language.}`}>
        <div className="season-fields"><LocalDateField label="Event starts" value={config.eventStartsAtMs} timezone={config.timezone} onChange={eventStartsAtMs => patch({eventStartsAtMs})}/><Field label="Event ends" help={`Optional · ${config.timezone}`}><Input type="datetime-local" value={config.eventEndsAtMs === null ? '' : toZonedDateInput(config.eventEndsAtMs,config.timezone)} onChange={e => patch({eventEndsAtMs:e.target.value ? fromZonedDateInput(e.target.value,config.timezone) : null})}/></Field><LocalDateField label="RSVP deadline" value={config.rsvpDeadlineMs} timezone={config.timezone} onChange={rsvpDeadlineMs => patch({rsvpDeadlineMs})}/><Field label="Event timezone"><Input maxLength={100} value={config.timezone} onChange={e => patch({ timezone: e.target.value })}/></Field></div>
        {config.delivery !== 'online' && <>{localized('venue', 'Venue', false, 300)}{localized('address', 'Venue address', false, 500)}</>}{localized('attendanceInstructions', 'Attendance instructions', true)}
      </Section>
      <Section title="3. Qualification and event rules" subtitle="Publish these before students compete for a place.">
        <div className="championship-rule"><strong>One frozen qualification order</strong><p>{CHAMPIONSHIP_TIE_COPY}</p><p>{config.delivery === 'online' && config.online?.qualificationMode === 'automatic' ? 'Eligible accounts are invited automatically. A decline or disqualification promotes the next eligible student before the RSVP deadline.' : 'Pending identity checks reserve places. A decline or disqualification promotes the next eligible student in that order.'}</p></div>
        {localized('rules', 'Event rules', true, 4000)}
      </Section>
      <Section title="4. Rewards" subtitle="Achievement medals record genuine milestones. Physical prizes are assigned from published final results.">
        <HonorsPreview/>
        {config.prizes.map((prize, index) => <div className="championship-prize-editor" key={index}>
          <div className="season-toolbar"><h3>Physical prize {index + 1}</h3><Button variant="ghost" onClick={() => patch({ prizes: config.prizes.filter((_, i) => i !== index) })}>Remove prize {index + 1}</Button></div>
          <div className="season-fields"><Field label={`Prize ${index + 1} ID`} help="A permanent reference for this prize."><Input maxLength={64} value={prize.id} onChange={e => patch({ prizes: config.prizes.map((item, i) => i === index ? { ...item, id: e.target.value } : item) })}/></Field><Field label={`Prize ${index + 1} highest eligible place`} help="For example, 3 awards this prize to places 1, 2 and 3."><Input type="number" min={1} max={config.capacity} value={Number.isFinite(prize.maximumPlace) ? prize.maximumPlace : ''} onChange={e => patch({ prizes: config.prizes.map((item, i) => i === index ? { ...item, maximumPlace: e.target.value ? Number(e.target.value) : Number.NaN } : item) })}/></Field>
            {(['en', 'uz'] as const).map(locale => <Field key={`name-${locale}`} label={`Prize ${index + 1} name (${locale.toUpperCase()})`}><Input maxLength={100} value={prize.name[locale]} onChange={e => patch({ prizes: config.prizes.map((item, i) => i === index ? { ...item, name: { ...item.name, [locale]: e.target.value } } : item) })}/></Field>)}
            {(['en', 'uz'] as const).map(locale => <Field key={`description-${locale}`} label={`Prize ${index + 1} description (${locale.toUpperCase()})`}><Textarea rows={2} maxLength={1000} value={prize.description[locale]} onChange={e => patch({ prizes: config.prizes.map((item, i) => i === index ? { ...item, description: { ...item.description, [locale]: e.target.value } } : item) })}/></Field>)}
          </div>
        </div>)}
        <Button variant="secondary" onClick={() => patch({ prizes: [...config.prizes, { id: `prize_${crypto.randomUUID().slice(0, 8)}`, name: { en: '', uz: '' }, description: { en: '', uz: '' }, maximumPlace: 1 }] })}>Add physical prize</Button>
        <p className="season-muted">The season’s titles, frames and covers are configured in its Rewards section. These achievement medals do not change rating or grant an equippable item.</p>
      </Section>
    </fieldset>
      <Section title="Save and review"><Field label="Event setup reason" help="A short note for the event’s activity record."><Textarea disabled={disabled} rows={2} maxLength={1000} value={reason} onChange={e => setReason(e.target.value)}/></Field>
        {!dirty && detail.online?.calendarError && <p className="season-notice" data-feedback="notice" role="alert">Schedule needs updating: {getErrorMessage(detail.online.calendarError, 'Check the final dates and round windows.')}. Update the schedule and save the draft.</p>}
        {!dirty && detail.online?.calendar && <details className="championship-details"><summary>Round calendar · {detail.online.calendar.waves} playing windows</summary><p className="season-muted">Minimum round window: {detail.online.calendar.minimumWindowMinutes} minutes · {config.timezone}</p><ol>{detail.online.calendar.windows.map(w => <li key={`${w.bracketType}-${w.roundNumber}-${w.finalNumber}`}>{w.bracketType === 'grand_final' ? `Grand final ${w.finalNumber}` : `${w.bracketType === 'losers' ? 'Losers' : 'Winners'} round ${w.roundNumber}`} · <EventTime value={Date.parse(w.opensAt)} timezone={config.timezone}/> – <EventTime value={Date.parse(w.closesAt)} timezone={config.timezone}/></li>)}</ol></details>}
        {issues.length > 0 && <details className="championship-validation"><summary>{issues.length} {issues.length === 1 ? 'item' : 'items'} to complete</summary><ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul></details>}
        <ErrorNotice error={save.error}/>{notice && <div className="season-notice season-notice--success" role="status">{notice}</div>}
        {!seasonPublished && <p className="season-notice">Publish the season before publishing its final details.</p>}
        <div className="season-toolbar"><Button loading={save.isPending} disabled={disabled || !dirty || stale || saveIssues.length > 0 || reason.trim().length < 5} onClick={() => void persist().catch(() => undefined)}>Save event draft</Button><Button variant="secondary" disabled={!can('seasons.publish') || !seasonPublished || dirty || stale || !saved || issues.length > 0 || !!detail.online?.calendarError} onClick={() => setPublishOpen(true)}>Review and publish event</Button><span className="season-muted">{dirty ? 'Unsaved changes' : `Saved revision ${revision}`}</span></div>
      </Section>
    </div>
    {publishOpen && <ReasonDialog title="Publish event details" submitLabel="Publish event details" onClose={() => setPublishOpen(false)} onSubmit={async reasonText => { await operation.mutateAsync({ seasonId: season.season.id, expectedRevision: revision, operation: 'publish', reason: reasonText }); }}><p>{championshipOperationDescriptions.publish}</p><EventFacts config={config}/></ReasonDialog>}
  </>;
}

function HonorsPreview() {
  return <div className="championship-honors">{[
    ['qualifier', 'Qualifier', 'A verified tournament invitation'],
    ['finalist', 'Finalist', 'A published finish in the final'],
    ['champion', 'Champion', 'First place in the final'],
  ].map(([id, title, description]) => <div key={id}><img src={`/assets/championship/${id}.webp`} alt={`${title} achievement medal`} width="72" height="72" loading="lazy"/><strong>{title}</strong><small>{description}</small></div>)}</div>;
}

function EventTime({ value, timezone }: { value: number; timezone: string }) {
  return <time dateTime={new Date(value).toISOString()} title={new Date(value).toISOString()}>{new Intl.DateTimeFormat('en', { timeZone: timezone, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(value)}</time>;
}
function EventFacts({ config }: { config: ChampionshipConfig }) {
  return <dl className="championship-facts"><div><dt>Event</dt><dd><EventTime value={config.eventStartsAtMs} timezone={config.timezone}/>{config.eventEndsAtMs && <> – <EventTime value={config.eventEndsAtMs} timezone={config.timezone}/></>}</dd></div><div><dt>Location</dt><dd>{config.delivery === 'online' ? 'Online · in the app' : <>{config.venue.en}<small>{config.address.en}</small></>}</dd></div><div><dt>RSVP deadline</dt><dd><EventTime value={config.rsvpDeadlineMs} timezone={config.timezone}/></dd></div><div><dt>Places</dt><dd>{config.capacity} · {config.timezone}</dd></div></dl>;
}

function EventDetails({ detail, season, onView }: { detail: ChampionshipAdminDetail; season: SeasonAdminDetail; onView: (view: View) => void }) {
  const { can } = useRBAC();
  const [request, setRequest] = useState<{ operation: ChampionshipOperation; revision: number; sourceRevision?: number } | null>(null);
  const operation = useChampionshipMutation(operateChampionship);
  const finalSeason = season.season.outcomeRevision > 0 && !season.season.cancellationReason && ['finalized', 'archived'].includes(season.season.state);
  const actions: { operation: ChampionshipOperation; enabled: boolean; help: string }[] = [];
  if (detail.state === 'published' && detail.config?.online?.qualificationMode !== 'automatic') actions.push({ operation: 'qualify', enabled: finalSeason, help: finalSeason ? 'The season has final results. You can now freeze the qualification roster.' : 'Qualification can be frozen after the online season is finalized.' });
  if (!detail.online && detail.state === 'inviting') actions.push({ operation: 'open_check_in', enabled: !!detail.config && detail.serverNowMs >= detail.config.rsvpDeadlineMs, help: detail.config && detail.serverNowMs >= detail.config.rsvpDeadlineMs ? 'Close unanswered invitations and begin recording attendance for confirmed students.' : 'Check-in can open after the invitation response deadline.' });
  if (!detail.online && detail.state === 'inviting' && detail.config && detail.serverNowMs >= detail.config.rsvpDeadlineMs) actions.push({ operation: 'expire_invitations', enabled: true, help: 'The RSVP deadline has passed. Close unanswered reservations.' });
  if (detail.sourceReview?.canPublishFrozenResults) actions.push({ operation: 'publish_frozen_results', enabled: can('seasons.review'), help: 'Review the corrected standings and publish the completed tournament using its original qualification list.' });
  const canCancel = !['completed', 'cancelled'].includes(detail.state || '') && can('seasons.cancel');
  return <>
    {detail.online && <OnlineFinalStatus detail={detail}/>}
    <div className="championship-overview-grid"><Section title="Event at a glance" subtitle={detail.config?.description.en}><EventFacts config={detail.config!}/><p className="season-muted">{detail.config?.attendanceInstructions.en}</p></Section>
      <Section title="Qualification and attendance"><dl className="championship-counts"><div><dt>Awaiting review</dt><dd>{detail.counts.pendingReview}</dd></div><div><dt>Invited</dt><dd>{detail.counts.invited}</dd></div><div><dt>Accepted</dt><dd>{detail.counts.accepted}</dd></div><div><dt>Checked in</dt><dd>{detail.counts.checkedIn}</dd></div></dl><Button variant="secondary" onClick={() => onView('candidates')}>Manage qualifiers</Button></Section></div>
    {actions.length > 0 && <Section title="Next step">{actions.map(item => <div className="championship-next-action" key={item.operation}><div><h3>{championshipOperationLabels[item.operation]}</h3><p>{item.help}</p></div><Button disabled={!can('seasons.operate') || !item.enabled || (!!detail.cutoff?.sourceChanged && item.operation !== 'publish_frozen_results')} onClick={() => setRequest({ operation: item.operation, revision: detail.revision, sourceRevision: item.operation === 'publish_frozen_results' ? detail.sourceReview?.currentOutcomeRevision : undefined })}>{championshipOperationLabels[item.operation]}</Button></div>)}</Section>}
    {detail.config?.online && <OnlineFinalSummary config={detail.config}/>}
    <Section title="Published rules"><p className="championship-prose">{detail.config?.rules.en}</p><div className="championship-rule"><strong>Tournament cutoff</strong><p>{CHAMPIONSHIP_TIE_COPY}</p>{detail.cutoff && <p>{detail.cutoff.selection === 'frozen' ? 'Frozen qualification list' : 'Provisional standings'} · {detail.cutoff.candidateCount.toLocaleString()} eligible students{detail.cutoff.cutoffRating !== null ? ` · Cutoff rating ${detail.cutoff.cutoffRating.toLocaleString()}` : ''}{detail.cutoff.tiedAtCutoff > 1 ? ` · ${detail.cutoff.tiedAtCutoff} students share the cutoff rating` : ''}</p>}</div>
      {detail.cutoff?.frozenAtMs && <p className="season-muted">Frozen <Timestamp value={detail.cutoff.frozenAtMs}/> · Season result revision {detail.cutoff.outcomeRevision}</p>}
    </Section>
    <Section title="Achievement medals"><HonorsPreview/></Section>
    {canCancel && <div className="championship-danger"><p>Cancel if this championship should close without publishing final awards.</p><Button variant="ghost" onClick={() => setRequest({ operation: 'cancel', revision: detail.revision })}>Cancel championship</Button></div>}
    {request && <ReasonDialog title={championshipOperationLabels[request.operation]} submitLabel={championshipOperationLabels[request.operation]} danger={request.operation === 'cancel'} onClose={() => setRequest(null)} onSubmit={async reason => { await operation.mutateAsync({ seasonId: detail.seasonId, expectedRevision: request.revision, operation: request.operation, reason, ...(request.sourceRevision !== undefined ? { expectedSourceRevision: request.sourceRevision } : {}) }); }}><p>{championshipOperationDescriptions[request.operation]}</p>{request.operation === 'publish_frozen_results' && <p>Original qualification: season result revision {detail.cutoff?.outcomeRevision}. Corrected standings reviewed: revision {request.sourceRevision}.</p>}<p>{detail.config?.title.en} · {detail.config?.capacity} places · {championshipStateLabels[detail.state!]}</p></ReasonDialog>}
  </>;
}

function Candidates({ detail }: { detail: ChampionshipAdminDetail }) {
  const { can } = useRBAC();
  const [cursor, setCursor] = useState<string>();
  const [review, setReview] = useState<ChampionshipReview | ''>('');
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [request, setRequest] = useState<{ decision: 'verified' | 'disqualified' | 'check_in'; candidates: ChampionshipCandidate[] } | null>(null);
  const readable = can('seasons.review');
  const query = useChampionshipCandidates(detail.seasonId, { cursor, review: review || undefined }, readable && !!detail.cutoff?.frozenAtMs);
  const reviewAction = useChampionshipMutation(reviewChampionshipCandidate);
  const checkInAction = useChampionshipMutation(checkInChampionshipCandidate);
  const mutable = ['inviting', 'check_in'].includes(detail.state || '') && !detail.cutoff?.sourceChanged && !detail.online?.tournamentId;
  const candidates = query.data?.candidates || [];
  const pending = candidates.filter(c => c.review === 'pending');
  if (!readable) return <NoAccess>Private qualification review requires seasons.review permission.</NoAccess>;
  if (!detail.cutoff?.frozenAtMs) return <Section title="Qualification"><Empty>The official qualification list will be available after the season ends and the final standings are frozen.</Empty></Section>;
  async function submit(reason: string) {
    if (!request) return;
    let completed = 0;
    try {
      for (const candidate of request.candidates) {
        const payload = { seasonId: detail.seasonId, userId: candidate.userId, expectedRevision: candidate.revision, reason };
        if (request.decision === 'check_in') await checkInAction.mutateAsync(payload);
        else await reviewAction.mutateAsync({ ...payload, decision: request.decision });
        completed += 1;
      }
      setSelected([]); setNotice(`${completed} ${completed === 1 ? 'student' : 'students'} updated.`);
    } catch (error) {
      if (completed > 0) {
        setNotice(`${completed} students were updated before the request stopped. The remaining students still need review.`);
        setRequest({ ...request, candidates: request.candidates.slice(completed) });
        setSelected(ids => ids.filter(id => request.candidates.slice(completed).some(c => c.userId === id)));
      }
      throw error;
    }
  }
  const requestTitle = request?.decision === 'verified' ? `Verify ${request.candidates.length === 1 ? request.candidates[0].displayName : `${request.candidates.length} students`}` : request?.decision === 'disqualified' ? 'Disqualify student' : 'Confirm event attendance';
  return <Section title="Qualification roster" subtitle={detail.online ? "Places follow the frozen season order. After the roster closes, manage disqualifications in the tournament." : "Places follow the frozen order. Verify identity before a student receives an invitation."}>
    <div className="championship-roster-tools"><Field label="Review status"><Select value={review} onChange={e => { setReview(e.target.value as ChampionshipReview | ''); setCursor(undefined); setSelected([]); }}><option value="">All students</option><option value="pending">Awaiting review</option><option value="verified">Verified</option><option value="disqualified">Disqualified</option></Select></Field><Button variant="secondary" loading={query.isFetching} onClick={() => void query.refetch()}>Refresh roster</Button>{mutable && detail.state === 'inviting' && <Button disabled={!selected.length || query.isFetching} onClick={() => setRequest({ decision: 'verified', candidates: pending.filter(c => selected.includes(c.userId)) })}>Verify selected ({selected.length})</Button>}</div>
    <ErrorNotice error={query.error}/>{query.isLoading && <p role="status">Loading students…</p>}{notice && <div className="season-notice season-notice--success" role="status">{notice}</div>}
    {query.data && (candidates.length > 0 ? <div className="season-table-wrap"><table className="season-table championship-roster"><thead><tr><th>{mutable && detail.state === 'inviting' && <input type="checkbox" aria-label="Select all awaiting review on this page" checked={pending.length > 0 && pending.every(c => selected.includes(c.userId))} disabled={!pending.length} onChange={e => setSelected(e.target.checked ? pending.map(c => c.userId) : [])}/>}</th><th>Order / student</th><th>Season record</th><th>Review</th><th>Invitation</th><th>Actions</th></tr></thead><tbody>{candidates.map(candidate => <tr key={candidate.userId}><td>{mutable && detail.state === 'inviting' && candidate.review === 'pending' && <input type="checkbox" aria-label={`Select ${candidate.displayName}`} checked={selected.includes(candidate.userId)} onChange={e => setSelected(ids => e.target.checked ? [...ids, candidate.userId] : ids.filter(id => id !== candidate.userId))}/>}</td><td><strong><span className="championship-order">{candidate.qualificationOrder}</span>{candidate.displayName}</strong><small>Season place {candidate.seasonPlace === null ? '—' : `#${candidate.seasonPlace}`}</small><details className="championship-account"><summary>Account reference</summary><code>{candidate.userId}</code></details></td><td data-label="Season record"><strong>{candidate.rating.toLocaleString()} rating</strong><small>{candidate.qualifyingGames} qualifying games · {candidate.distinctOpponents} opponents</small></td><td data-label="Review"><Status value={candidate.review}/>{candidate.reviewReason && <small>{candidate.reviewReason}</small>}</td><td data-label="Invitation"><Status value={candidate.invitation}/>{candidate.waitlistPosition !== null && <small>Waitlist #{candidate.waitlistPosition}</small>}{candidate.checkedInAtMs && <small><Timestamp value={candidate.checkedInAtMs}/></small>}</td><td><div className="championship-row-actions">{mutable && detail.state === 'inviting' && candidate.review === 'pending' && <Button size="sm" onClick={() => setRequest({ decision: 'verified', candidates: [candidate] })}>Verify</Button>}{mutable && candidate.review !== 'disqualified' && <Button size="sm" variant="ghost" onClick={() => setRequest({ decision: 'disqualified', candidates: [candidate] })}>Disqualify</Button>}{mutable && detail.state === 'check_in' && candidate.invitation === 'accepted' && can('seasons.operate') && <Button size="sm" onClick={() => setRequest({ decision: 'check_in', candidates: [candidate] })}>Check in</Button>}</div></td></tr>)}</tbody></table></div> : <Empty>No students match this review status.</Empty>)}
    <Pagination cursor={cursor} next={query.data?.nextCursor} loading={query.isFetching} setCursor={next => { setCursor(next); setSelected([]); }}/>
    {request && <ReasonDialog title={requestTitle} submitLabel={request.decision === 'verified' ? 'Verify and update invitations' : request.decision === 'disqualified' ? 'Disqualify student' : 'Confirm check-in'} danger={request.decision === 'disqualified'} onClose={() => setRequest(null)} onSubmit={submit}>
      <p>{request.decision === 'verified' ? 'Confirm you have checked these students’ eligibility and identity. Available seats receive in-app invitations; other verified students remain on the ordered waitlist.' : request.decision === 'disqualified' ? 'This removes the student from this championship and promotes the next eligible candidate. The decision is final for this event.' : 'Confirm the student is present at the venue and their identity matches the accepted invitation.'}</p><ul className="championship-review-names">{request.candidates.map(c => <li key={c.userId}>#{c.qualificationOrder} · {c.displayName}</li>)}</ul>
    </ReasonDialog>}
  </Section>;
}

function Results({ detail }: { detail: ChampionshipAdminDetail }) {
  const { can } = useRBAC();
  const [cursor, setCursor] = useState<string>();
  const published = useChampionshipResults(detail.seasonId, cursor, detail.state === 'completed');
  const finishers = useChampionshipFinishers(detail.seasonId, !detail.online && detail.state === 'check_in' && can('seasons.review') && can('seasons.operate'));
  const operation = useChampionshipMutation(operateChampionship);
  const [places, setPlaces] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [review, setReview] = useState<{ revision: number; rows: ChampionshipResultInput[] } | null>(null);
  const rows: ChampionshipResultInput[] = (finishers.data || []).filter(c => !!places[c.userId]?.trim()).map(c => ({ userId: c.userId, place: Number(places[c.userId]), ...(notes[c.userId]?.trim() ? { note: notes[c.userId].trim() } : {}) })).sort((a, b) => a.place - b.place);
  const invalid = rows.length > 0 && !rows.some(row => row.place === 1) || rows.some(row => !Number.isSafeInteger(row.place) || row.place < 1 || row.place > (detail.config?.capacity || 1000)) || new Set(rows.map(row => row.place)).size !== rows.length;
  if (detail.state === 'completed') return <Section title="Official final results" subtitle="Published finish places are permanent. Prize delivery is recorded separately."><ErrorNotice error={published.error}/>{published.isLoading && <p role="status">Loading final results…</p>}{published.data && <div className="championship-result-list">{published.data.results.map(result => <div key={result.userId}><strong className="championship-result-place">#{result.place}</strong><img src={`/assets/championship/${result.place === 1 ? 'champion' : 'finalist'}.webp`} alt="" width="52" height="52"/><div><strong>{result.displayName}</strong>{result.note && <p>{result.note}</p>}</div><Status value={result.place === 1 ? 'champion' : 'finalist'}/></div>)}{published.data.results.length === 0 && <Empty>No published finishers were returned.</Empty>}</div>}<Pagination cursor={cursor} next={published.data?.nextCursor} loading={published.isFetching} setCursor={setCursor}/></Section>;
  if (detail.online) return <OnlineResults detail={detail}/>;
  if (detail.state !== 'check_in') return <Section title="Live-event results"><Empty>Final places can be recorded after check-in opens. The online qualification order does not determine the live champion.</Empty></Section>;
  if (detail.cutoff?.sourceChanged) return <NoAccess>Final results are paused because the source season was corrected after qualification.</NoAccess>;
  if (!can('seasons.review') || !can('seasons.operate')) return <NoAccess>Recording live results requires qualification review and season operations permissions.</NoAccess>;
  return <Section title="Record the live-event finish" subtitle="Enter official places for students who checked in. Leave students without a published finish blank.">
    <ErrorNotice error={finishers.error}/>{finishers.isLoading && <p role="status">Loading checked-in students…</p>}
    {finishers.data && (finishers.data.length > 0 ? <>
      <div className="season-table-wrap"><table className="season-table championship-results-editor"><thead><tr><th>Student</th><th>Finish place</th><th>Public result note</th></tr></thead><tbody>{finishers.data.map(candidate => <tr key={candidate.userId}><td><strong>{candidate.displayName}</strong><small>Checked in <Timestamp value={candidate.checkedInAtMs}/></small></td><td><Input type="number" min={1} max={detail.config?.capacity} aria-label={`Finish place for ${candidate.displayName}`} value={places[candidate.userId] || ''} onChange={e => setPlaces({ ...places, [candidate.userId]: e.target.value })}/></td><td><Input maxLength={500} aria-label={`Result note for ${candidate.displayName}`} placeholder="Optional" value={notes[candidate.userId] || ''} onChange={e => setNotes({ ...notes, [candidate.userId]: e.target.value })}/></td></tr>)}</tbody></table></div>
      {invalid && <p className="season-notice season-notice--error" data-feedback="notice" role="alert">Include first place and use unique whole numbers within the event capacity.</p>}
      <div className="season-toolbar"><Button disabled={!rows.length || invalid || finishers.isFetching} onClick={() => setReview({ revision: detail.revision, rows })}>Review {rows.length} final {rows.length === 1 ? 'result' : 'results'}</Button><Button variant="secondary" loading={finishers.isFetching} onClick={() => void finishers.refetch()}>Refresh checked-in students</Button></div>
    </> : <Empty>No students have checked in yet. Confirm attendance in Qualification first.</Empty>)}
    {review && <ReasonDialog title="Publish final results" submitLabel="Publish final results" onClose={() => setReview(null)} onSubmit={async reason => { await operation.mutateAsync({ seasonId: detail.seasonId, expectedRevision: review.revision, operation: 'publish_results', reason, results: review.rows }); }}><p>{championshipOperationDescriptions.publish_results}</p><ol className="championship-review-names">{review.rows.map(row => <li key={row.userId}>#{row.place} · {finishers.data?.find(c => c.userId === row.userId)?.displayName || row.userId}{row.note ? ` — ${row.note}` : ''}</li>)}</ol><p>{review.rows.length} of {finishers.data?.length || 0} checked-in students will have published finishes.</p></ReasonDialog>}
  </Section>;
}

function PrizeDelivery({ detail }: { detail: ChampionshipAdminDetail }) {
  const { can } = useRBAC();
  const [cursor, setCursor] = useState<string>();
  const query = useChampionshipFulfillments(detail.seasonId, cursor, can('seasons.operate') && detail.state === 'completed');
  const action = useChampionshipMutation(recordChampionshipFulfillment);
  const [request, setRequest] = useState<{ item: ChampionshipFulfillment; state: 'fulfilled' | 'unclaimed' } | null>(null);
  if (!can('seasons.operate')) return <NoAccess>Prize delivery records require season operations permission.</NoAccess>;
  return <Section title="Physical prize delivery" subtitle="Record a handover only after it has actually happened. No delivery or payment is performed by this screen.">
    {detail.state !== 'completed' && <Empty>Prize records are created when live results are published.</Empty>}
    <ErrorNotice error={query.error}/>{query.isLoading && <p role="status">Loading prize records…</p>}
    {query.data && (query.data.fulfillments.length > 0 ? <div className="season-table-wrap"><table className="season-table"><thead><tr><th>Prize</th><th>Recipient account</th><th>Delivery</th><th>Record</th></tr></thead><tbody>{query.data.fulfillments.map(item => <tr key={item.id}><td><strong>{item.prize.name.en}</strong><small>{item.prize.description.en}</small></td><td><code className="championship-account-id">{item.userId}</code></td><td><Status value={item.state}/>{item.recordedAtMs && <small><Timestamp value={item.recordedAtMs}/></small>}{item.reason && <small>{item.reason}</small>}</td><td><div className="championship-row-actions">{item.state !== 'fulfilled' && <Button size="sm" variant="secondary" onClick={() => setRequest({ item, state: 'fulfilled' })}>Record handover</Button>}{item.state !== 'unclaimed' && <Button size="sm" variant="ghost" onClick={() => setRequest({ item, state: 'unclaimed' })}>Mark unclaimed</Button>}</div></td></tr>)}</tbody></table></div> : <Empty>No physical prizes were assigned to these results.</Empty>)}
    <Pagination cursor={cursor} next={query.data?.nextCursor} loading={query.isFetching} setCursor={setCursor}/>
    {request && <ReasonDialog title={request.state === 'fulfilled' ? 'Record prize handover' : 'Mark prize unclaimed'} submitLabel={request.state === 'fulfilled' ? 'Record handover' : 'Mark unclaimed'} onClose={() => setRequest(null)} onSubmit={async reason => { await action.mutateAsync({ seasonId: detail.seasonId, fulfillmentId: request.item.id, expectedRevision: request.item.revision, state: request.state, reason }); }}><p><strong>{request.item.prize.name.en}</strong></p><p>Recipient: <code className="championship-account-id">{request.item.userId}</code></p><p>{request.state === 'fulfilled' ? 'Confirm the recipient has received this prize. Record a handover reference without including private identification or address details.' : 'Record why this prize has not been claimed. This changes the delivery record only.'}</p></ReasonDialog>}
  </Section>;
}

function EventAudit({ seasonId }: { seasonId: string }) {
  const { can } = useRBAC();
  const [cursor, setCursor] = useState<string>();
  const query = useChampionshipAudit(seasonId, cursor, can('seasons.audit'));
  if (!can('seasons.audit')) return <NoAccess>The event activity log requires season audit permission.</NoAccess>;
  return <Section title="Event activity" subtitle="Recorded decisions, with the responsible operator and reason."><ErrorNotice error={query.error}/>{query.isLoading && <p role="status">Loading activity…</p>}{query.data && (query.data.audit.length > 0 ? <ol className="championship-activity">{query.data.audit.map(item => <li key={item.id}><div><strong>{item.action.replaceAll('_', ' ')}</strong><time dateTime={new Date(item.createdAtMs).toISOString()}>{new Date(item.createdAtMs).toLocaleString()}</time></div><p>{item.reason}</p><small>Operator {item.actorId}</small><JsonEvidence value={{ operationId: item.operationId, before: item.before, after: item.after }} label="View recorded change"/></li>)}</ol> : <Empty>No championship activity has been recorded yet.</Empty>)}<Pagination cursor={cursor} next={query.data?.nextCursor} loading={query.isFetching} setCursor={setCursor}/></Section>;
}

function NoAccess({ children }: { children: ReactNode }) { return <div className="season-notice">{children}</div>; }
function ReasonDialog({ title, submitLabel, children, onSubmit, onClose, danger = false }: { title: string; submitLabel: string; children: ReactNode; onSubmit: (reason: string) => Promise<void>; onClose: () => void; danger?: boolean }) {
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function submit() {
    if (pending || reason.trim().length < 5) return;
    setPending(true); setError(null);
    try { await onSubmit(reason.trim()); onClose(); } catch (error) { setError(error); } finally { setPending(false); }
  }
  return <Modal open onClose={() => !pending && onClose()} ariaLabel={title}><div className="season-dialog championship-dialog"><span className="season-eyebrow">Review action</span><h2>{title}</h2><div className="championship-dialog__summary">{children}</div><Field label="Decision reason" help="At least 5 characters. This note is private to event operators."><Textarea autoFocus rows={3} maxLength={1000} value={reason} disabled={pending} onChange={e => setReason(e.target.value)}/></Field><ErrorNotice error={error}/>{!!error && /timeout|network/i.test(String(error)) && <p className="season-muted">The outcome is uncertain. Retry the unchanged action to reuse its request identity, or refresh the event to inspect the saved result.</p>}<div className="season-toolbar"><Button variant="secondary" disabled={pending} onClick={onClose}>Back</Button><Button variant={danger ? 'danger' : 'primary'} loading={pending} disabled={reason.trim().length < 5} onClick={() => void submit()}>{submitLabel}</Button></div></div></Modal>;
}

function OnlineResults({ detail }: { detail: ChampionshipAdminDetail }) {
  const { can } = useRBAC();
  const [confirm, setConfirm] = useState(false);
  const operation = useChampionshipMutation(operateChampionship);
  return <Section title="Tournament results" subtitle="Finish places come from completed online matches.">
    <OnlineFinalStatus detail={detail}/>
    {detail.online?.tournamentId && <Link className="championship-link" to={`/tournaments/${detail.online.tournamentId}`}>Review bracket and recorded matches →</Link>}
    {detail.online?.status === 'results_review' && !detail.config?.online?.operationsPolicy && can('seasons.operate') && <Button onClick={() => setConfirm(true)}>Publish recorded tournament results</Button>}
    {detail.config?.online?.operationsPolicy && <p className="season-muted">Review appeals and publish results in the linked tournament. Medals and prize records are then created automatically. Complete replays before publication; championship awards are permanent.</p>}
    {confirm && <ReasonDialog title="Publish recorded tournament results" submitLabel="Publish results" onClose={() => setConfirm(false)} onSubmit={async reason => { await operation.mutateAsync({ seasonId: detail.seasonId, expectedRevision: detail.revision, operation: 'sync_online_results', reason }); }}><p>{championshipOperationDescriptions.sync_online_results}</p></ReasonDialog>}
  </Section>;
}
