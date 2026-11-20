import { getErrorMessage } from '../../lib/errors';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import adminNakama from '../../lib/nakama';
import { Button, Input, Select } from '../ui';
import { getTournamentDetailQueryKey, TOURNAMENTS_QUERY_KEY } from '../../domains/tournaments/api';
import { useAdminAuthStore } from '../../stores/authStore';

function Icon({size=16,path}:{size?:number;path:string}) {return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path}/></svg>;}
const Check=({size}:{size:number})=><Icon size={size} path="m5 12 4 4 10-10"/>;
const Search=({size}:{size:number})=><Icon size={size} path="M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0"/>;
const UserPlus=({size}:{size:number})=><Icon size={size} path="M15 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M12 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M19 8v6M16 11h6"/>;
const X=({size}:{size:number})=><Icon size={size} path="m6 6 12 12M18 6 6 18"/>;

type Candidate = {userId:string;displayName:string;username:string;avatarUrl:string|null;mmr:number|null;lastPlayedAt:string|null;eligible:boolean;eligibilityReason?:string|null;registered:boolean;invitationStatus:string|null};
type Invitation = Pick<Candidate,'userId'|'displayName'|'username'|'avatarUrl'|'eligible'> & {revision:number;status:string;invitedAt:string;acceptedAt:string|null;checkedInAt:string|null};
type Roster = {invitations:Invitation[];hasMore:boolean;total:number;reservedSlots:number;publicSlots:number;registered:{invited:number;public:number};acceptBy:string;checkInDeadline:string;editable:boolean};
const active = ['invited','accepted','checked_in','waitlisted'];
const statusLabel = (value:string) => ({invited:'Awaiting response',accepted:'Accepted · needs check-in',checked_in:'Checked in',waitlisted:'Waitlisted',declined:'Declined',revoked:'Withdrawn by organizer',expired:'Expired'}[value] || value);
const time = (value:string|null) => value ? new Date(value).toLocaleString() : 'No rated games recorded';

export default function TournamentInvitationRoster({tournamentId,canManage}:{tournamentId:string;canManage:boolean}) {
  const owner=useAdminAuthStore(state=>state.admin?.userId || 'guest');
  return <InvitationRoster key={`${owner}:${tournamentId}:${canManage}`} tournamentId={tournamentId} canManage={canManage}/>;
}

function InvitationRoster({tournamentId,canManage}:{tournamentId:string;canManage:boolean}) {
  const queryClient=useQueryClient();
  const pending=useRef(false),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const [search,setSearch]=useState(''),[minMmr,setMin]=useState(''),[maxMmr,setMax]=useState(''),[days,setDays]=useState('');
  const [filters,setFilters]=useState({search:'',minMmr:'',maxMmr:'',activityDays:''}),[offset,setOffset]=useState(0);
  const [selected,setSelected]=useState<Record<string,Candidate>>({}),[preview,setPreview]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
  const [rosterOffset,setRosterOffset]=useState(0);
  const [busy,setBusy]=useState(false),[revoke,setRevoke]=useState<Invitation|null>(null),[reason,setReason]=useState('');
  const roster=useQuery({queryKey:['admin','tournamentInvitations',tournamentId,rosterOffset],queryFn:()=>adminNakama.rpc<Roster>('admin_tournament_invitations',{tournamentId,offset:rosterOffset}),refetchInterval:30000,refetchIntervalInBackground:false});
  useEffect(()=>{const timer=window.setTimeout(()=>{setFilters({search,minMmr,maxMmr,activityDays:days});setOffset(0);},300);return()=>window.clearTimeout(timer);},[search,minMmr,maxMmr,days]);
  const candidates=useQuery({queryKey:['admin','tournamentCandidates',tournamentId,filters,offset],queryFn:()=>adminNakama.rpc<{candidates:Candidate[];hasMore:boolean;ratingSource:string;ratingTopic:string|null}>('admin_tournament_invitations',{tournamentId,action:'candidates',...filters,offset}),enabled:canManage&&roster.data?.editable===true});
  const available=(c:Candidate)=>c.eligible&&!c.registered&&!active.includes(c.invitationStatus || '');
  const chosen=Object.values(selected),data=roster.data;
  async function act(action:'invite'|'revoke',userIds:string[]) {
    if(pending.current||!canManage||!data?.editable)return;
    pending.current=true;setBusy(true);setError('');setMessage('');
    try {
      const result=await adminNakama.rpc<{changed:number}>('admin_tournament_invitations',{tournamentId,action,userIds,reason:action==='revoke'?reason:undefined,expectedInvitationRevision:action==='revoke'?revoke?.revision:undefined});
      if(!mounted.current)return;
      setMessage(action==='invite'?`${result.changed} invitation${result.changed===1?'':'s'} sent.`:'Invitation withdrawn. Eligible waitlisted players can take the freed place.');
      setSelected({});setPreview(false);setRevoke(null);setReason('');
      await Promise.all([roster.refetch(),candidates.refetch(),queryClient.invalidateQueries({queryKey:getTournamentDetailQueryKey(tournamentId)}),queryClient.invalidateQueries({queryKey:TOURNAMENTS_QUERY_KEY})]);
    }catch(e){if(mounted.current)setError(getErrorMessage(e, "Change unconfirmed. Refresh the invitation list before trying again."));}finally{pending.current=false;if(mounted.current)setBusy(false);}
  }
  function toggle(candidate:Candidate) {setSelected(current=>{const next={...current};if(next[candidate.userId])delete next[candidate.userId];else if(Object.keys(next).length<200)next[candidate.userId]=candidate;return next;});}
  return <section className="workspace-section" aria-labelledby="invitation-roster-title">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="invitation-roster-title">Invitations</h2><span className="text-sm text-slate-500">{data?`${data.registered.invited} / ${data.reservedSlots} reserved · ${data.registered.public} / ${data.publicSlots} public`:'Loading roster…'}</span></div>
    {roster.error && <p data-feedback="notice" role="alert">{getErrorMessage(roster.error, "Couldn’t load the invitation list. Refresh to try again.")}</p>}
    {error && <p data-feedback="notice" role="alert" className="text-red-600 my-3">{error}</p>}
    {message && <p role="status" className="text-emerald-700 my-3">{message}</p>}
    {data && <>
      <p className="text-sm text-slate-500 my-3">Accept by {time(data.acceptBy)} · Check in by {time(data.checkInDeadline)}</p>
      <details className="text-sm text-slate-500 mb-4"><summary className="cursor-pointer">Entry and replacement rules</summary><p className="mt-2">Reserved places stay reserved. Invitations do not enroll a player: they accept, then check in. Checked-in reserves wait in check-in order. Before the acceptance deadline and bracket creation, withdraw an invitation with a reason and invite a replacement. Previous responses remain in the audit history. Once a bracket exists, use match and participant operations; played results stay intact.</p></details>
      {canManage && data.editable && <>
        <div className="grid sm:grid-cols-4 gap-3">
          <label className="workspace-field sm:col-span-2"><span className="flex items-center gap-2"><Search size={15}/>Find players</span><Input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Name, username, or account ID" /></label>
          <label className="workspace-field"><span>Minimum MMR</span><Input type="number" min={0} max={10000} value={minMmr} onChange={e=>setMin(e.target.value)}/></label>
          <label className="workspace-field"><span>Maximum MMR</span><Input type="number" min={0} max={10000} value={maxMmr} onChange={e=>setMax(e.target.value)}/></label>
          <label className="workspace-field"><span>Rated activity</span><Select value={days} onChange={e=>setDays(e.target.value)}><option value="">Any time</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></Select></label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 py-3"><p className="text-sm text-slate-500">{candidates.data?.ratingSource==='topic'?`${candidates.data.ratingTopic} rating`:'Global rating'} · {chosen.length} selected (up to 200)</p><div className="flex gap-2"><Button size="sm" variant="secondary" disabled={busy||candidates.isFetching} onClick={()=>setSelected(current=>{const next={...current};for(const c of candidates.data?.candidates || [])if(available(c)&&Object.keys(next).length<200)next[c.userId]=c;return next;})}>Select eligible on this page</Button><Button size="sm" disabled={busy||!chosen.length} leftIcon={<UserPlus size={15}/>} onClick={()=>setPreview(true)}>Review {chosen.length || ''}</Button></div></div>
        {candidates.error && <p data-feedback="notice" role="alert">{getErrorMessage(candidates.error, "Couldn’t load the invitation list. Refresh to try again.")}</p>}
        {preview ? <div className="border-y border-slate-200 py-4" aria-label="Review selected players">
          <h3>Review {chosen.length} players</h3><p className="text-sm text-slate-500 my-2">{data.reservedSlots-data.registered.invited} reserved places remain. Extra check-ins wait for a vacancy. Account eligibility is checked again when sending and checking in.</p>
          <ul className="divide-y divide-slate-100 max-h-72 overflow-auto">{chosen.map(c=><li className="flex items-center gap-3 py-2" key={c.userId}><span className="flex-1 min-w-0"><strong>{c.displayName}</strong><small className="block text-slate-500 break-all">@{c.username} · {c.userId}</small></span><span>{c.mmr ?? '—'} MMR</span><Button size="sm" variant="ghost" aria-label={`Remove ${c.displayName} from selection`} onClick={()=>toggle(c)}><X size={16}/></Button></li>)}</ul>
          <div className="flex gap-2 mt-4"><Button loading={busy} disabled={!chosen.length} onClick={()=>void act('invite',chosen.map(c=>c.userId))}>Send {chosen.length} invitations</Button><Button variant="secondary" disabled={busy} onClick={()=>setPreview(false)}>Back to search</Button></div>
        </div> : <>
          <div className="divide-y divide-slate-100" aria-busy={candidates.isFetching}>{candidates.data?.candidates.map(c=><label key={c.userId} className={`flex items-center gap-3 py-3 ${available(c)?'cursor-pointer':'opacity-60'}`}>
            <input type="checkbox" className="h-4 w-4 accent-red-500" aria-label={`Select ${c.displayName}, ${c.username}`} checked={!!selected[c.userId]} disabled={busy||!available(c)||(!selected[c.userId]&&chosen.length>=200)} onChange={()=>toggle(c)}/>
            {c.avatarUrl?<img src={c.avatarUrl} alt="" loading="lazy" className="h-9 w-9 rounded-full object-cover"/>:<span className="h-9 w-9 rounded-full bg-slate-100 flex items-center justify-center" aria-hidden="true">{c.displayName.slice(0,1)}</span>}
            <span className="flex-1 min-w-0"><strong className="block truncate">{c.displayName}</strong><small className="block text-slate-500 break-all">@{c.username} · {c.userId}</small><small className="block text-slate-500">{!c.eligible?(c.eligibilityReason==='banned'?'Banned account':c.eligibilityReason==='disabled'?'Disabled account':c.eligibilityReason==='bot'?'Bot account':'Ineligible account'):c.registered?'Already registered':active.includes(c.invitationStatus || '')?statusLabel(c.invitationStatus || ''):time(c.lastPlayedAt)}</small></span><span className="text-sm tabular-nums">{c.mmr ?? '—'} MMR</span>
          </label>)}</div>
          {!candidates.isFetching&&candidates.data?.candidates.length===0&&<p className="py-4 text-slate-500">No players match these filters.</p>}
          <div className="flex justify-between items-center py-3"><Button size="sm" variant="secondary" disabled={offset===0||candidates.isFetching} onClick={()=>setOffset(Math.max(0,offset-100))}>Previous</Button><span className="text-sm text-slate-500">Page {offset/100+1}</span><Button size="sm" variant="secondary" disabled={!candidates.data?.hasMore||candidates.isFetching} onClick={()=>setOffset(offset+100)}>Next</Button></div>
        </>}
      </>}
      {!data.editable && <p className="text-sm text-slate-500 mb-4">Invitation changes are closed for this event.</p>}
      <h3 className="mt-5">Selected roster <span className="text-slate-500 font-normal">({data.total})</span></h3>
      {data.invitations.length===0?<p className="text-sm text-slate-500 py-4">No invitations yet.</p>:<ul className="divide-y divide-slate-100">{data.invitations.map(i=><li key={i.userId} className="flex flex-wrap items-center gap-3 py-3"><span className="flex-1 min-w-0"><strong>{i.displayName}</strong><small className="block text-slate-500 break-all">@{i.username} · {i.userId}</small></span><span className="text-sm flex items-center gap-1">{i.status==='checked_in'&&<Check size={15}/>} {statusLabel(i.status)}{!i.eligible?' · Ineligible':''}</span>{canManage&&data.editable&&active.includes(i.status)&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>{setRevoke(i);setReason('');}}>Withdraw invitation</Button>}</li>)}</ul>}
      {(rosterOffset>0||data.hasMore)&&<div className="flex justify-between items-center py-3"><Button size="sm" variant="secondary" disabled={rosterOffset===0||roster.isFetching} onClick={()=>setRosterOffset(Math.max(0,rosterOffset-100))}>Previous invitations</Button><span className="text-sm text-slate-500">{rosterOffset+1}–{rosterOffset+data.invitations.length} of {data.total}</span><Button size="sm" variant="secondary" disabled={!data.hasMore||roster.isFetching} onClick={()=>setRosterOffset(rosterOffset+100)}>Next invitations</Button></div>}
      {revoke && canManage && data.editable && <div className="border-y border-slate-200 py-4"><h3>Withdraw {revoke.displayName}’s invitation</h3><p className="text-sm text-slate-500 my-2">Their response remains in history. A checked-in reserve may take their place.</p><label className="workspace-field"><span>Reason shown to the player</span><Input value={reason} maxLength={300} onChange={e=>setReason(e.target.value)}/></label><div className="flex gap-2 mt-3"><Button variant="danger" loading={busy} disabled={reason.trim().length<3} onClick={()=>void act('revoke',[revoke.userId])}>Withdraw invitation</Button><Button variant="secondary" disabled={busy} onClick={()=>setRevoke(null)}>Keep invitation</Button></div></div>}
    </>}
  </section>;
}
