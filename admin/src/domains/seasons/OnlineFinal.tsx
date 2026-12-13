import OperationsPolicyFields from '../../components/tournaments/OperationsPolicyFields';
import { operationsPreset } from '../../../../lib/tournamentOperations';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CHAMPIONSHIP_BRACKET_SIZES, championshipBracketSize, createDefaultOnlineChampionshipSettings } from '../../../../server/src/shared/championship';
import type { ChampionshipAdminDetail, ChampionshipConfig, ChampionshipOnlineSettings } from './championshipContracts';
import { useCategories } from '../../hooks/useCategories';
import QuestionPoolPicker from '../../components/tournaments/QuestionPoolPicker';
import { Button, Field, Input, Section, Select } from './components';

type Props = { config: ChampionshipConfig; onChange: (patch: Partial<ChampionshipConfig>) => void };
export function ChampionshipCapacity({ config, onChange, label = 'Tournament places' }: Props & { label?: string }) {
  const [custom, setCustom] = useState(!CHAMPIONSHIP_BRACKET_SIZES.some(n => n === config.capacity));
  const resize = (capacity: number) => onChange({ capacity, online: { ...config.online!, minParticipants: Math.min(config.online!.minParticipants, capacity) } });
  return <div className="season-fields"><Field label={label} help="Choose a standard bracket or a custom invitation limit."><Select value={custom ? 'custom' : config.capacity} onChange={e => { setCustom(e.target.value === 'custom'); if (e.target.value !== 'custom') resize(Number(e.target.value)); }}>{CHAMPIONSHIP_BRACKET_SIZES.map(n => <option key={n} value={n}>{n} players</option>)}<option value="custom">Custom number</option></Select></Field>
    {custom && <Field label="Custom invitation limit" help={`Uses a ${championshipBracketSize(config.capacity)}-slot bracket. Unfilled slots receive byes.`}><Input type="number" min={2} max={128} value={config.capacity} onChange={e => resize(Number(e.target.value))}/></Field>}</div>;
}
export function OnlineFinalSettings({ config, onChange, embedded = false, bankField }: Props & { embedded?: boolean; bankField?: ReactNode }) {
  const o = config.online!;
  const { categories, error, isLoading, refreshCategories } = useCategories();
  const [poolOpen, setPoolOpen] = useState(!!o.questionPoolIds?.length);
  const patch = (next: Partial<ChampionshipOnlineSettings>) => {
    const online = { ...o, ...next };
    if (online.operationsPolicy) online.operationsPolicy = { ...online.operationsPolicy, timezone: config.timezone, publication: online.resultsMode === 'review' ? 'manual' : 'automatic' };
    onChange({ online });
  };
  const choose = (key: 'format' | 'qualificationMode' | 'startMode' | 'resultsMode', label: string, options: [string, string][]) => <Field label={label}><Select value={o[key]} onChange={e => patch({ [key]: e.target.value })}>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</Select></Field>;
  const content = <>
    <div className="season-toolbar"><span className="season-muted">Starting points</span>{[{ title: 'Quick · 32', capacity: 32, questionCount: 7, timePerQuestionMs: 10000, finalBestOf: 1 as const }, { title: 'Championship · 128', capacity: 128, questionCount: 10, timePerQuestionMs: 15000, finalBestOf: 3 as const }].map(preset => <Button key={preset.title} variant="secondary" onClick={() => onChange({ capacity: preset.capacity, online: { ...createDefaultOnlineChampionshipSettings(preset.capacity, config.timezone), topicKey: o.topicKey, questionCount: preset.questionCount, timePerQuestionMs: preset.timePerQuestionMs, finalBestOf: preset.finalBestOf } })}>{preset.title}</Button>)}</div>
    <div className="season-fields">
      {choose('format', 'Bracket format', [['single_elimination','Single elimination'],['double_elimination','Double elimination']])}
      {choose('qualificationMode', 'Qualification review', [['automatic','Automatically invite eligible qualifiers'],['review','Organizer verifies qualifiers']])}
      <Field label="Reserve places" help="Next eligible players are promoted in frozen season order before the RSVP deadline."><Input type="number" min={0} max={1000} value={o.reserveCount} onChange={e => patch({ reserveCount: Number(e.target.value) })}/></Field>
      <Field label="Minimum confirmed players" help="The event is cancelled if fewer players accept before the deadline."><Input type="number" min={2} max={config.capacity} value={o.minParticipants} onChange={e => patch({ minParticipants: Number(e.target.value) })}/></Field>
      {choose('startMode', 'Start control', [['scheduled','Automatically at the scheduled time'],['manual','Organizer starts after the scheduled time']])}
      {choose('resultsMode', 'Result publication', [['automatic','Automatically publish recorded results'],['review','Organizer reviews before publication']])}
      {o.startMode === 'scheduled' && <Field label="Start grace period (minutes)" help="Cancel if the scheduled bracket cannot start within this window."><Input type="number" min={5} max={120} value={o.startGraceMinutes} onChange={e => patch({ startGraceMinutes: Number(e.target.value) })}/></Field>}
    </div>
    <details className="championship-details"><summary>Schedule, check-in and appeals</summary>
      {o.operationsPolicy ? <OperationsPolicyFields value={o.operationsPolicy} sharedEventSettings onChange={operationsPolicy => patch({ operationsPolicy })}/> : <Button variant="secondary" onClick={() => patch({ operationsPolicy: operationsPreset('live', config.timezone) })}>Add schedule and referee controls</Button>}
      <p className="season-muted">Save the draft to validate the round calendar. Publish results in the linked tournament after appeals and replays are resolved. Championship medals and prizes follow automatically; published championship results are permanent.</p>
    </details>
    <details className="championship-details" open><summary>Gameplay and question bank</summary>
      {error && <p data-feedback="notice" role="alert">{error} <Button type="button" variant="secondary" disabled={isLoading} onClick={() => void refreshCategories()}>Reload topics</Button></p>}
      <div className="season-fields">{bankField || <Field label="Final question topic" help="Choose a tournament-only topic. Create one in Topics before publishing this final."><Select value={o.topicKey || ''} onChange={e => patch({ topicKey: e.target.value || undefined, questionPoolIds: undefined })}><option value="">Choose a topic</option>{categories.filter(c => c.isActive && (c.tournamentOnly || c.effectiveTournamentOnly) && !categories.some(child => child.parentId === c.id && child.isActive)).map(c => <option key={c.id} value={c.categoryKey}>{c.name}</option>)}</Select></Field>}
        <Field label="Questions per game"><Input type="number" min={3} max={50} value={o.questionCount} onChange={e => patch({ questionCount: Number(e.target.value) })}/></Field>
        <Field label="Seconds per question"><Input type="number" min={5} max={60} value={o.timePerQuestionMs / 1000} onChange={e => patch({ timePerQuestionMs: Number(e.target.value) * 1000 })}/></Field>
        {(['earlyBestOf','semifinalBestOf','finalBestOf'] as const).map((key, i) => <Field key={key} label={['Early rounds','Semifinals','Finals'][i]}><Select value={o[key]} onChange={e => patch({ [key]: Number(e.target.value) })}>{[1,3,5].map(n => <option key={n} value={n}>Best of {n}</option>)}</Select></Field>)}
      </div>
      <div className="online-final-checks"><label><input type="checkbox" checked={o.allowSpectators} onChange={e => patch({ allowSpectators: e.target.checked })}/> Allow spectators (live questions are visible)</label>{o.format === 'double_elimination' && <label><input type="checkbox" checked={o.grandFinalReset} onChange={e => patch({ grandFinalReset: e.target.checked })}/> Reset the grand final if the undefeated player loses</label>}<label><input type="checkbox" checked={poolOpen} onChange={e => { setPoolOpen(e.target.checked); if (!e.target.checked) patch({ questionPoolIds: undefined }); }}/> Select a specific question pool</label></div>
      {poolOpen && o.topicKey && <QuestionPoolPicker key={o.topicKey} fixedCategory={o.topicKey} value={o.questionPoolIds || []} onChange={ids => patch({ questionPoolIds: ids.length ? ids : undefined })}/>}
      <p className="season-muted">The bank needs {o.questionCount + 15} distinct playable questions, including overtime. Empty bracket slots receive byes. No bots are added. Final games do not change rating.</p>
    </details>
  </>;
  return embedded ? <div className="championship-setup">{content}</div> : <Section title="Online tournament" subtitle="Published rules are fixed. Pause, resume and disqualify players from the linked tournament once the roster closes.">{content}</Section>;
}
export function OnlineFinalSummary({ config }: { config: ChampionshipConfig }) {
  const o = config.online!;
  return <Section title="Tournament rules" className="online-final-summary"><dl className="championship-facts">
    <div><dt>Bracket</dt><dd>{o.format === 'double_elimination' ? 'Double' : 'Single'} elimination · {championshipBracketSize(config.capacity)} slots</dd></div>
    <div><dt>Invitations</dt><dd>{config.capacity} places · {o.reserveCount} reserves<small>Minimum {o.minParticipants} confirmed</small></dd></div>
    <div><dt>Games</dt><dd>{o.questionCount} questions · {o.timePerQuestionMs / 1000}s each</dd></div>
    <div><dt>Series</dt><dd>Early BO{o.earlyBestOf} · Semifinals BO{o.semifinalBestOf} · Finals BO{o.finalBestOf}</dd></div>
    <div><dt>Start</dt><dd>{o.startMode === 'scheduled' ? 'Automatic at the scheduled time' : 'Organizer starts the final'}</dd></div>
    <div><dt>Results</dt><dd>{o.resultsMode === 'review' ? 'Organizer review before publication' : 'Automatic after appeals close'}</dd></div>
    <div><dt>Qualification</dt><dd>{o.qualificationMode === 'review' ? 'Organizer verifies qualifiers' : 'Eligible qualifiers invited automatically'}</dd></div>
    {o.operationsPolicy && <><div><dt>Schedule</dt><dd>{o.operationsPolicy.mode === 'multi_day' ? `${o.operationsPolicy.dayStart}–${o.operationsPolicy.dayEnd} · ${o.operationsPolicy.roundsPerDay} rounds/day` : 'Live rounds'}<small>{config.timezone}</small></dd></div><div><dt>Attendance & appeals</dt><dd>{o.operationsPolicy.checkinMinutes ? `Check-in ${o.operationsPolicy.checkinMinutes} min before play` : 'Ready-up at each match'}<small>{o.operationsPolicy.appealMinutes ? `${o.operationsPolicy.appealMinutes}-minute appeal window` : 'No appeal window'}</small></dd></div></>}
    {o.format === 'double_elimination' && <div><dt>Grand-final reset</dt><dd>{o.grandFinalReset ? 'Enabled' : 'Disabled'}</dd></div>}
    <div><dt>Spectators</dt><dd>{o.allowSpectators ? 'Allowed' : 'Disabled'}</dd></div>
  </dl></Section>;
}
const stages: Record<string, string> = { waiting_for_season: 'Waiting for finalized season results', inviting: 'Invitations open', scheduled: 'Bracket scheduled', awaiting_start: 'Waiting for the organizer to start', playing: 'Tournament in progress', paused: 'Tournament paused', results_review: 'Recorded results ready for review', results_pending: 'Waiting for appeals and result publication', completed: 'Results published', cancelled: 'Final cancelled', attention: 'Organizer attention needed' };
const reasons: Record<string, string> = { source_changed: 'The source season was corrected. Review the correction before taking further action.', season_unsettled: 'The season did not finalize before the invitation deadline.', insufficient_entrants: 'Too few eligible players accepted their invitations.', content_unavailable: 'The question bank is not ready. Check the selected topic and distinct question count.', admissions_paused: 'Competition admission is paused. Automation will retry.', no_winner: 'No eligible winner completed a played match. No champion or prizes were awarded.', start_delayed: 'The scheduled start grace period expired.', entrant_review: 'An entrant is no longer eligible. Review the linked tournament roster.', service_unavailable: 'Automation needs attention and will retry. Check the server logs.', cancelled: 'The event was cancelled.' };
export function OnlineFinalStatus({ detail }: { detail: ChampionshipAdminDetail }) {
  if (!detail.online) return null;
  return <div className="online-final-status" role="status"><div><strong>{stages[detail.online.status]}</strong><p>{detail.online.entrants} confirmed · minimum {detail.online.minimumEntrants}{detail.online.reason ? ` · ${reasons[detail.online.reason]}` : ''}</p></div>{detail.online.tournamentId && <Link className="championship-link" to={`/tournaments/${detail.online.tournamentId}`}>Open tournament →</Link>}</div>;
}
