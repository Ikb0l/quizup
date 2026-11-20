import { playerErrorText } from '../../lib/player-feedback';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../../shared/lib/nakama';
import { personalCalendarWindows } from '../../../../lib/tournamentOperations';
import type { OperationsDetail, OperationsWindow } from '../../../../lib/tournamentOperations';
import { PlayerPortrait } from '../social/SocialUI';
import { TournamentMatchClock } from './TournamentMatchClock';
import '../../styles/tournament-operations.css';

export function TournamentOperationsPanel({ tournamentId, participant, active, onChanged, playAction, rules, refreshRequest = 0 }: {
  tournamentId: string; participant: boolean; active: boolean; onChanged: () => void;
  playAction?: { matchId: string; label: string; busy: boolean; onPlay: () => void }; rules?: ReactNode; refreshRequest?: number;
}) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<OperationsDetail | null>(null), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [actionFailure, setActionFailure] = useState<{ action: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false), [matchId, setMatchId] = useState(''), [kind, setKind] = useState('technical');
  const [description, setDescription] = useState(''), [evidence, setEvidence] = useState('');
  const [startsAt, setStartsAt] = useState(''), [endsAt, setEndsAt] = useState('');
  const [noteCase, setNoteCase] = useState(''), [note, setNote] = useState('');
  const [withdrawReason, setWithdrawReason] = useState('');
  const latest = useRef(0), mounted = useRef(true), executing = useRef(false);
  const pending = useRef<{ hash: string; operationId: string } | null>(null);
  const refresh = useCallback(async () => {
    const request = ++latest.current;
    try {
      const result = await nakama.rpc<OperationsDetail>('get_tournament_operations', { tournamentId });
      if (mounted.current && request === latest.current) { setData(result); setError(''); }
    } catch (e) { if (mounted.current && request === latest.current) setError(playerErrorText(t, e, 'schedule')); }
  }, [tournamentId, t]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden && !executing.current) void refresh(); }, 15000);
    const invalidate = () => { mounted.current = false; latest.current++; };
    return () => { invalidate(); window.clearInterval(timer); };
  }, [refresh, refreshRequest]);
  const act = async (action: string, values: Record<string, unknown>) => {
    if (executing.current) return;
    executing.current = true; setBusy(true); setActionFailure(null); setNotice('');
    const hash = JSON.stringify({ tournamentId, action, values });
    if (pending.current?.hash !== hash) pending.current = { hash, operationId: crypto.randomUUID() };
    try {
      await nakama.rpc('tournament_operations_action', { tournamentId, action, data: values, operationId: pending.current.operationId });
      pending.current = null;
      if (mounted.current) {
        setNotice(action === 'checkin' ? '' : t('tournamentOps.saved'));
        if (action === 'open_case') { setDescription(''); setEvidence(''); }
        if (action === 'case_note') { setNote(''); setNoteCase(''); }
        if (action === 'withdraw') setWithdrawReason('');
        if (action === 'availability') { setStartsAt(''); setEndsAt(''); }
        await refresh(); onChanged();
      }
    } catch (cause) {
      const task = action === 'checkin' ? 'checkin' : action === 'open_case' || action === 'case_note' ? 'request' : action === 'withdraw' ? 'withdraw' : 'update';
      if (mounted.current) setActionFailure({ action, text: playerErrorText(t, cause, task) });
    }
    finally { executing.current = false; if (mounted.current) setBusy(false); }
  };
  const actionNotice = (action: string) => actionFailure?.action === action
    ? <p data-feedback="notice" role="alert">{actionFailure.text}</p> : null;
  const date = (value?: string | null) => value ? new Date(value).toLocaleString(i18n.language, { month: i18n.language.startsWith('uz') ? '2-digit' : 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  const round = (w: Pick<OperationsWindow, 'bracketType' | 'roundNumber'> & { finalNumber?: number; matchNumber?: number }) => w.bracketType === 'grand_final' ? t((w.finalNumber ?? w.matchNumber) === 2 ? 'tournamentOps.finalReset' : 'tournamentOps.final') : t('tournamentOps.round', { bracket: t(w.bracketType === 'losers' ? 'tournamentOps.losers' : 'tournamentOps.winners'), number: w.roundNumber });
  if (!data) return <section className="t-ops"><p data-feedback="notice" role={error ? 'alert' : 'status'}>{error || t('tournamentOps.loading')}</p>{error && <button className="t-ops-button" onClick={() => void refresh()}>{t('tournamentOps.refresh')}</button>}</section>;
  if (!data.enabled) return null;
  const now = Date.parse(data.serverNow), timezone = data.policy?.timezone || 'UTC';
  const localDay = (value: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
  const ownWindows = data.matches.filter(m => !['completed','forfeit','bye'].includes(m.status) && m.admission.opensAt && m.admission.closesAt).map(m => ({ opensAt: m.admission.opensAt!, closesAt: m.admission.closesAt!, checkinAt: new Date(Date.parse(m.admission.opensAt!) - (data.policy?.checkinMinutes || 0) * 60000).toISOString() }));
  const days = Array.from(new Set([...data.windows, ...ownWindows].filter(w => Date.parse(w.checkinAt) <= now && Date.parse(w.closesAt) > now).map(w => localDay(w.opensAt))));
  const ownMatch = data.matches.find(m => !['completed', 'forfeit', 'bye'].includes(m.status));
  const checkinDays = participant && active && data.policy && data.policy.checkinMinutes > 0 ? days : [];
  const ownDay = ownMatch?.admission.opensAt ? localDay(ownMatch.admission.opensAt) : null;
  const pendingCheckin = checkinDays.find(day => day === ownDay && !data.checkins.includes(day))
    || checkinDays.find(day => !data.checkins.includes(day));
  const checkedIn = checkinDays.length > 0 && !pendingCheckin;
  const canRequest = participant && data.matches.length > 0 && data.publicationState !== 'published';
  const time = (value: string) => new Date(value).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const shortDate = (value: string) => new Date(value).toLocaleDateString(i18n.language, { month: i18n.language.startsWith('uz') ? '2-digit' : 'short', day: 'numeric' });
  const calendar = personalCalendarWindows(data.windows, data.matches, data.policy?.checkinMinutes || 0);
  return <section className="t-ops" aria-busy={busy} aria-label={t('tournamentOps.title')}>
    {data.heldReason && <p className="t-ops-status">{t('tournamentOps.held')}: {data.heldReason}</p>}
    {data.outageAt && <p className="t-ops-status">{t('tournamentOps.outage')}</p>}
    {error && <p data-feedback="notice" role="alert" className="t-ops-error">{error}</p>}{notice && <p role="status" className="t-ops-success">{notice}</p>}
    {ownMatch && <section className="t-ops-match" aria-label={t('tournamentOps.yourMatch')}>
      <div className="t-ops-match__heading">
        <span>{round(ownMatch)}</span>
        <span className="t-ops-match__state" data-ready={ownMatch.admission.state === 'ready' || undefined}>{t(`tournamentOps.states.${ownMatch.admission.state}`, t('tournamentOps.awaiting'))}</span>
      </div>
      <div className="t-ops-pairing">
        {[ownMatch.player1Name, ownMatch.player2Name].map((name, index) => <div className="t-ops-player" key={index}>
          <PlayerPortrait name={name || t('tournaments.playerTbd', 'TBD')} />
          <strong>{name || t('tournaments.playerTbd', 'TBD')}</strong>
        </div>)}
        <span className="t-ops-versus" aria-hidden="true">vs</span>
      </div>
      <TournamentMatchClock admission={ownMatch.admission} serverNow={data.serverNow} />
      <div className="t-ops-match__action">
        {playAction && playAction.matchId === ownMatch.id ? <button className="t-ops-button t-ops-primary" disabled={busy || playAction.busy} onClick={playAction.onPlay}>{playAction.label}</button>
          : pendingCheckin ? <button className="t-ops-button t-ops-primary" disabled={busy} onClick={() => void act('checkin', { date: pendingCheckin })}>{t('tournamentOps.checkin')}</button>
          : checkedIn ? <span className="t-ops-confirmed" role="status">✓ {t('tournamentOps.checkedIn')}</span> : null}
      </div>
    </section>}
    {!ownMatch && participant && active && <p className="t-ops-row t-ops-secondary">{t('tournamentDetail.waitingPairing', 'Waiting for your next match')}</p>}
    {!ownMatch && pendingCheckin && <div className="t-ops-heading t-ops-row"><strong>{t('tournamentOps.dayCheckin')}</strong><button className="t-ops-button t-ops-primary" disabled={busy} onClick={() => void act('checkin', { date: pendingCheckin })}>{t('tournamentOps.checkin')}</button></div>}
    {actionNotice('checkin')}
    <details className="t-ops-calendar"><summary>{t('tournamentOps.fullSchedule')}<span className="t-ops-summary-meta">{calendar.length}</span></summary>
      <ol>{calendar.map(w => <li className="t-ops-calendar__row" key={w.id}>
        <div><strong>{round(w)}</strong>{w.personal && <small>{t('tournamentOps.yourMatch')}</small>}{w.heldReason && <small>{t('tournamentOps.held')}: {w.heldReason}</small>}</div>
        <div className="t-ops-calendar__time"><time dateTime={w.opensAt}>{shortDate(w.opensAt)}</time><span>{time(w.opensAt)} – {new Date(w.opensAt).toDateString() === new Date(w.closesAt).toDateString() ? '' : shortDate(w.closesAt) + ' · '}{time(w.closesAt)}</span></div>
      </li>)}</ol>
    </details>
    {(participant || data.cases.length > 0) && <details className="t-ops-help"><summary>{t('tournamentOps.helpOptions')}{data.cases.filter(c => c.status === 'open').length > 0 && <span className="t-ops-summary-meta">{data.cases.filter(c => c.status === 'open').length}</span>}</summary>
    {participant && active && <details><summary>{t('tournamentOps.availability')}</summary>{actionNotice('availability')}<p className="t-ops-secondary">{t('tournamentOps.availabilityHint')}</p>{data.availability.map((w, i) => <div className="t-ops-heading t-ops-row" key={i}><span>{date(w.startsAt)} – {date(w.endsAt)}</span><button className="t-ops-button" disabled={busy} onClick={() => void act('availability', { windows: data.availability.filter((_, index) => index !== i) })}>{t('tournamentOps.remove')}</button></div>)}<form className="t-ops-form" onSubmit={e => { e.preventDefault(); void act('availability', { windows: [...data.availability, { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() }] }); }}><label>{t('tournamentOps.from')}<input disabled={busy} required type="datetime-local" value={startsAt} onChange={e => setStartsAt(e.target.value)} /></label><label>{t('tournamentOps.until')}<input disabled={busy} required type="datetime-local" min={startsAt} value={endsAt} onChange={e => setEndsAt(e.target.value)} /></label><button className="t-ops-button" disabled={busy || data.availability.length >= 30}>{t('tournamentOps.addTime')}</button></form></details>}
    {canRequest && <details><summary>{t('tournamentOps.support')}</summary>{actionNotice('open_case')}<form className="t-ops-form" onSubmit={e => { e.preventDefault(); void act('open_case', { matchId: matchId || ownMatch?.id || data.matches[0]?.id, kind, description, evidence: evidence.split('\n').map(s => s.trim()).filter(Boolean) }); }}><label>{t('tournamentOps.match')}<select disabled={busy} aria-label={t('tournamentOps.match')} required value={matchId || ownMatch?.id || data.matches[0]?.id} onChange={e => setMatchId(e.target.value)}>{data.matches.map(m => <option key={m.id} value={m.id}>{round(m)} · {m.player1Name} — {m.player2Name}</option>)}</select></label><label>{t('tournamentOps.requestType')}<select disabled={busy} aria-label={t('tournamentOps.requestType')} value={kind} onChange={e => setKind(e.target.value)}>{['technical', 'reschedule', 'dispute'].map(k => <option key={k} value={k}>{t(`tournamentOps.kinds.${k}`)}</option>)}</select></label><label>{t('tournamentOps.description')}<textarea disabled={busy} required minLength={5} maxLength={2000} rows={4} value={description} onChange={e => setDescription(e.target.value)} /></label><label>{t('tournamentOps.evidence')}<textarea disabled={busy} maxLength={5004} rows={2} value={evidence} onChange={e => setEvidence(e.target.value)} placeholder="https://…" /></label><p className="t-ops-secondary">{t('tournamentOps.supportHint', { minutes: data.policy?.appealMinutes })}</p><button className="t-ops-button t-ops-primary" disabled={busy}>{t('tournamentOps.send')}</button></form></details>}
    {(canRequest || data.cases.length > 0) && <details onToggle={event => { if (event.currentTarget.open) void refresh(); }}><summary>{t('tournamentOps.myRequests')}</summary>{!data.cases.length && <p>{t('tournamentOps.noRequests')}</p>}{actionNotice('case_note')}{data.cases.map(c => <article key={c.id} className="t-ops-row"><strong>{t(`tournamentOps.kinds.${c.kind}`, c.kind)} · {t(`tournamentOps.caseStatus.${c.status}`, c.status)}</strong><p className="t-ops-prewrap">{c.description}</p>{c.evidence.map((link, i) => <a key={link} href={link} target="_blank" rel="noreferrer">{t('tournamentOps.evidenceLink', { number: i + 1 })} ↗</a>)}{c.notes.map((n, i) => <p className="t-ops-note" key={i}>{n.body}</p>)}{c.resolution && <p>{t('tournamentOps.decision')}: {c.resolution}</p>}{c.status === 'open' && <>{noteCase === c.id ? <form className="t-ops-form" onSubmit={e => { e.preventDefault(); void act('case_note', { caseId: c.id, body: note }); }}><label>{t('tournamentOps.addNote')}<textarea disabled={busy} required minLength={5} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} /></label><button className="t-ops-button" disabled={busy}>{t('tournamentOps.send')}</button></form> : <button className="t-ops-button" onClick={() => setNoteCase(c.id)}>{t('tournamentOps.addNote')}</button>}</>}</article>)}</details>}
    {participant && active && <details><summary>{t('tournamentOps.withdraw')}</summary>{actionNotice('withdraw')}<p>{t('tournamentOps.withdrawHint')}</p><form className="t-ops-form" onSubmit={e => { e.preventDefault(); void act('withdraw', { reason: withdrawReason }); }}><label>{t('tournamentOps.reason')}<textarea disabled={busy} required minLength={5} maxLength={1000} value={withdrawReason} onChange={e => setWithdrawReason(e.target.value)} /></label><button className="t-ops-button t-ops-danger" disabled={busy}>{t('tournamentOps.confirmWithdraw')}</button></form></details>}
    </details>}
    <details className="t-ops-event-rules"><summary>{t('tournamentOps.rulesDetails')}</summary>{rules}<p className="t-ops-secondary">{t('tournamentOps.localTimes', { timezone })}</p><dl className="t-ops-rules"><dt>{t('tournamentOps.attendance')}</dt><dd>{t('tournamentOps.minutes', { count: data.policy?.noShowMinutes })}</dd><dt>{t('tournamentOps.disconnect')}</dt><dd>{t('tournamentOps.seconds', { count: data.policy?.disconnectSeconds })}</dd><dt>{t('tournamentOps.appeals')}</dt><dd>{t('tournamentOps.minutes', { count: data.policy?.appealMinutes })}</dd><dt>{t('tournamentOps.rest')}</dt><dd>{t('tournamentOps.minutes', { count: data.policy?.restMinutes })}</dd><dt>{t('tournamentOps.publication')}</dt><dd>{t(data.policy?.publication === 'manual' ? 'tournamentOps.manualPublication' : 'tournamentOps.autoPublication')}</dd></dl></details>
    {data.publications.length > 0 && <details><summary>{t('tournamentOps.publications')}</summary>{data.publications.map(p => <p className="t-ops-row" key={p.version}>{t('tournamentOps.version', { number: p.version })} · {date(p.created_at)}</p>)}</details>}

  </section>;
}
