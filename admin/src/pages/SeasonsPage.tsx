import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { useDebounce } from '../hooks/useDebounce';
import { useRBAC } from '../hooks/useRBAC';
import { PageHeader } from '../components/ui';
import rpcWithSchema from '../lib/rpc';
import { useSeasonsQuery, useSeasonQuery } from '../domains/seasons/api';
import type { SeasonAdminDetail, SeasonSummary } from '../domains/seasons/contracts';
import { Button, Input, Section, ErrorNotice, Timestamp, Status, Empty } from '../domains/seasons/components';
import { SeasonControlPanel } from '../domains/seasons/Control';
import { DraftEditor, RulesSummary } from '../domains/seasons/RulesEditor';
import { Monitoring, Operations, Jobs, Pagination } from '../domains/seasons/Operations';
import { Participants, Cases, Audit } from '../domains/seasons/Evidence';
import { ChampionshipWorkspace } from '../domains/seasons/Championship';
import { SeasonSetup } from '../domains/seasons/Setup';
import { SeasonProgress, SeasonSeriesList, SeasonServiceReadiness } from '../domains/seasons/WorkflowStatus';
import { useSeasonWorkflow } from '../domains/seasons/workflowApi';
import '../domains/seasons/seasons.css';
const tabs = ['overview','setup','rules','championship','operations','participants','cases','jobs','audit'] as const;
export default function SeasonsPage() {
  const { can } = useRBAC(); const [params,setParams] = useSearchParams();
  const id = params.get('season') || ''; const duplicate = id === 'new' ? params.get('duplicate') || undefined : undefined;
  const [feedback,setFeedback] = useState('');
  const [advanced,setAdvanced] = useState(false);
  const workflow = useSeasonWorkflow(duplicate || (id === 'new' ? '' : id),can('seasons.view'));
  const query = useSeasonQuery(duplicate || (id === 'new' ? '' : id),can('seasons.view'));
  function select(seasonId: string, tab?: string, duplicateFrom?: string) { const next = new URLSearchParams(); if (seasonId) next.set('season',seasonId); if (tab) next.set('tab',tab); if (duplicateFrom) next.set('duplicate',duplicateFrom); setParams(next); setFeedback(''); }
  function onSaved(detail: SeasonAdminDetail) { if (id !== detail.season.id) select(detail.season.id,detail.season.state === 'draft' ? 'setup' : 'overview'); else { if (detail.season.state !== 'draft' && ['rules','setup'].includes(params.get('tab') || '')) { const next = new URLSearchParams(params); next.set('tab','overview'); setParams(next); } setFeedback(detail.season.state === 'draft' ? 'Draft saved. Review the schedule and rewards below.' : detail.season.state === 'scheduled' ? 'Season scheduled. Automatic processing will follow the published dates.' : `Season ${detail.season.state.replaceAll('_',' ')}.`); void query.refetch(); } }
  function setTab(tab: string) { if (['rules','operations','cases','jobs','audit'].includes(tab)) setAdvanced(true); const next = new URLSearchParams(params); next.set('tab',tab); setParams(next); }
  const tab = tabs.find(t => t === params.get('tab') && (t !== 'setup' || !query.data || query.data.season.state === 'draft')) || (query.data?.season.state === 'draft' || id === 'new' ? 'setup' : 'overview');
  if (!can('seasons.view')) return <div className="season-workspace"><PageHeader title="Seasons"/><Empty>Requires seasons.view to access season competitions.</Empty></div>;
  return <div className="season-workspace"><PageHeader title={id === 'new' ? duplicate ? 'Duplicate season' : 'Create season' : query.data?.season.name.en || 'Seasons'} subtitle={id ? 'Manage the competition, recognize progress and run the final.' : 'One shared topic. A month of progress. A place in the championship.'} actions={<div className="season-toolbar">{id && <Button variant="secondary" onClick={() => select('')}>All seasons</Button>}{id && id !== 'new' && <Button variant="ghost" loading={query.isFetching} onClick={() => void query.refetch()}>Refresh season</Button>}{!id && can('seasons.edit_drafts') && <Button onClick={() => select('new','setup')}>Create season</Button>}{query.data && id !== 'new' && can('seasons.edit_drafts') && <Button variant="secondary" onClick={() => select('new','setup',query.data.season.id)}>Duplicate to new draft</Button>}</div>}/>
    {!id ? <SeasonList onSelect={seasonId => select(seasonId)}/> : <><ErrorNotice error={query.error}/>{query.error && <p className="text-sm text-slate-600">{query.data ? 'Showing the last successfully loaded revision.' : 'Season data is unavailable. This is not an empty season.'}</p>}{query.isLoading && <p role="status">Loading season…</p>}{feedback && <div className="season-notice season-notice--success" role="status">{feedback}</div>}
      {id === 'new' && duplicate && <ErrorNotice error={workflow.error}/>}
      {id === 'new' && (!duplicate || query.data && workflow.data) && (tab === 'rules' ? <DraftEditor key={duplicate || 'new'} detail={duplicate ? query.data : undefined} duplicateFromId={duplicate} onSaved={onSaved}/> : <SeasonSetup key={duplicate || 'new'} duplicate={duplicate ? query.data : undefined} duplicateWorkflow={duplicate ? workflow.data : undefined} onSaved={onSaved} onAdvanced={() => setTab('rules')}/>)}
      {id !== 'new' && query.data && <><div className="season-detail-meta"><div className="season-toolbar"><Status value={query.data.season.state}/>{query.data.season.admissionsPaused && <Status value="admissions_paused"/>}<span>Season #{query.data.season.seasonNumber}</span><span>{query.data.rules.topics.map(t => t.label.en).join(' · ') || 'Topic not selected'}</span></div><span>Revision {query.data.season.revision}{query.data.season.outcomeRevision > 0 ? ` · Result ${query.data.season.outcomeRevision}` : ''}</span></div><nav className="season-workspace-nav" aria-label="Season workspace">{tabs.filter(t => (t !== 'setup' || query.data.season.state === 'draft') && (advanced || t === tab || ['overview','setup','championship','participants'].includes(t))).map(t => <button key={t} aria-current={tab === t ? 'page' : undefined} onClick={() => setTab(t)}>{t === 'rules' ? query.data.season.state === 'draft' ? 'Advanced rules' : 'Published rules' : t === 'cases' ? 'Integrity cases' : t === 'setup' ? 'Setup' : t[0].toUpperCase() + t.slice(1)}</button>)}<button aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>{advanced ? 'Less detail' : 'Advanced ▾'}</button></nav>
        {tab === 'overview' && <><SeasonProgress detail={query.data} onSection={setTab}/>{advanced && <Monitoring detail={query.data} onSection={setTab}/>}</>}
        {tab === 'setup' && <><ErrorNotice error={workflow.error}/>{workflow.isLoading && <p role="status">Loading setup…</p>}{workflow.data && <SeasonSetup key={query.data.season.id} workflow={workflow.data} onSaved={onSaved} onAdvanced={() => setTab('rules')}/>}</>}
        {tab === 'championship' && <ChampionshipWorkspace key={query.data.season.id} season={query.data}/>}
        {tab === 'rules' && (query.data.season.state === 'draft' ? <DraftEditor key={query.data.season.id} detail={query.data} onSaved={onSaved}/> : <Section title="Published rules" subtitle={`Frozen rules revision ${query.data.season.rulesRevision} · Presentation revision ${query.data.season.presentationRevision}`}><p className="season-notice">Competitive rules and promised reward identities are read-only after publication. Use the permitted operations for a recorded text correction or a pre-admission reschedule.</p><RulesSummary rules={query.data.rules}/><p className="break-all text-xs text-slate-600">Rule hash: {query.data.season.rulesHash || 'Unavailable'}</p></Section>)}
        {tab === 'operations' && <Operations detail={query.data} onUpdated={onSaved}/>}
        {tab === 'participants' && <Participants detail={query.data} onUpdated={onSaved}/>}
        {tab === 'cases' && <Cases detail={query.data} onUpdated={onSaved}/>}
        {tab === 'jobs' && <Jobs seasonId={id}/>}
        {tab === 'audit' && <Audit seasonId={id}/>}
      </>}
    </>}
  </div>;
}
function SeasonList({ onSelect }: { onSelect: (seasonId: string) => void }) {
  const [upcomingCursor,setUpcomingCursor] = useState<string>(); const [historyCursor,setHistoryCursor] = useState<string>(); const [search,setSearch] = useState(''); const debouncedSearch = useDebounce(search.trim(),300);
  const filter = { search:debouncedSearch || undefined };
  const current = useSeasonsQuery({ ...filter,states:['active','settling'] });
  const upcoming = useSeasonsQuery({ ...filter,states:['draft','scheduled'],cursor:upcomingCursor });
  const history = useSeasonsQuery({ ...filter,states:['finalized','archived','cancelled'],cursor:historyCursor });
  const refreshing = current.isFetching || upcoming.isFetching || history.isFetching;
  return <><div className="season-toolbar"><label className="season-field flex-1"><span>Search all seasons</span><Input maxLength={100} placeholder="Name, number or state" value={search} onChange={e => { setSearch(e.target.value); setUpcomingCursor(undefined); setHistoryCursor(undefined); }}/></label><Button variant="secondary" loading={refreshing} onClick={() => void Promise.all([current.refetch(),upcoming.refetch(),history.refetch()])}>Refresh list</Button></div><SeasonCollection title="Current competitions" query={current} states={['active','settling']} onSelect={onSelect}/><SeasonCollection title="Upcoming and drafts" query={upcoming} states={['draft','scheduled']} onSelect={onSelect} cursor={upcomingCursor} setCursor={setUpcomingCursor}/><SeasonCollection title="Season history" query={history} states={['finalized','archived','cancelled']} onSelect={onSelect} cursor={historyCursor} setCursor={setHistoryCursor}/><SeasonServiceReadiness/><SeasonSeriesList/><details className="season-setup-details"><summary>Advanced service controls and history</summary><SeasonControlPanel/><LegacyHistory/></details></>;
}
function SeasonCollection({title,query,states,onSelect,cursor,setCursor}:{title:string;query:ReturnType<typeof useSeasonsQuery>;states:string[];onSelect:(seasonId:string)=>void;cursor?:string;setCursor?:(cursor?:string)=>void}) {
  return <Section title={title}><ErrorNotice error={query.error}/>{query.error&&<p className="text-sm text-slate-600">{query.data?'Showing the last successfully loaded page.':'This season list is unavailable; no successful empty result was returned.'}</p>}{query.isLoading&&<p role="status">Loading {title.toLowerCase()}…</p>}{query.data&&<><SeasonRows rows={query.data.seasons.filter(s=>states.includes(s.state))} onSelect={onSelect}/>{setCursor&&<Pagination cursor={cursor} next={query.data.nextCursor} loading={query.isFetching} setCursor={setCursor}/>}<p className="text-xs text-slate-600 mt-3">Server snapshot <Timestamp value={query.data.serverNowMs}/></p></>}</Section>;
}
function SeasonRows({ rows,onSelect }: { rows: SeasonSummary[]; onSelect: (seasonId: string) => void }) {
  if (!rows.length) return <Empty>No seasons in this section on the current page.</Empty>;
  return <div className="season-table-wrap"><table className="season-table"><thead><tr><th>Season / state</th><th>Scope and schedule</th><th>Participation</th><th>Required attention</th><th>Workspace</th></tr></thead><tbody>{rows.map(s => <tr key={s.id}><td><strong>{s.name.en}</strong><small>#{s.seasonNumber} · Revision {s.revision}</small><Status value={s.state}/>{s.admissionsPaused && <small>Admissions paused</small>}</td><td>{s.scope === 'global' ? 'Global' : `Topic ${s.topicId}`}<small><Timestamp value={s.scheduledStartsAtMs}/></small><small>Ends <Timestamp value={s.endsAtMs}/></small><small>{s.timezone}</small></td><td>{s.participants.toLocaleString()} participants<small>{s.qualifiedPlayers.toLocaleString()} qualified</small></td><td>{s.pendingResults} pending results<small>{s.openCases} open cases</small><Status value={s.delivery}/></td><td><Button variant="secondary" onClick={() => onSelect(s.id)}>Open season</Button></td></tr>)}</tbody></table></div>;
}
const legacySchema = z.object({ seasons: z.array(z.object({ id: z.string(), name: z.string().nullable().optional(), seasonNumber: z.number().optional(), startDate: z.string().nullable().optional(), endDate: z.string().nullable().optional(), isActive: z.boolean().optional(), rewardsDistributed: z.boolean().optional() })).optional().default([]) });
function LegacyHistory() { const [open,setOpen] = useState(false); const query = useQuery({ queryKey: ['admin','seasons','legacy'], queryFn: () => rpcWithSchema('admin_list_seasons',{ includeInactive:true },legacySchema), enabled:open }); return <Section title="Legacy records" subtitle="Historical flags do not prove version-two outcomes or cosmetic delivery."><Button variant="secondary" onClick={() => setOpen(!open)}>{open ? 'Hide legacy records' : 'Load legacy records'}</Button>{open && <><ErrorNotice error={query.error}/>{query.isLoading && <p role="status">Loading legacy records…</p>}{query.data && (query.data.seasons.length ? <div className="season-table-wrap"><table className="season-table"><thead><tr><th>Legacy season</th><th>Dates</th><th>Recorded flags</th></tr></thead><tbody>{query.data.seasons.map(s => <tr key={s.id}><td>{s.name || 'Unnamed legacy season'}<small>#{s.seasonNumber || 'Unknown'} · Legacy</small></td><td>{s.startDate || 'Unavailable'} → {s.endDate || 'Unavailable'}</td><td>Active: {s.isActive ? 'yes' : 'no'}<small>Legacy distribution flag: {s.rewardsDistributed ? 'yes' : 'no'}</small></td></tr>)}</tbody></table></div> : <Empty>No legacy records returned.</Empty>)}</>}</Section>; }
