import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { seasonDependencyImpactSchema } from './contracts';
import { useRBAC } from '../../hooks/useRBAC';
import { useAdminAuthStore } from '../../stores/authStore';
import rpcWithSchema from '../../lib/rpc';
import { Button } from '../../components/ui';
export function SeasonDependencyImpact({kind,id,lazy=false}:{kind:'topic'|'rank'|'reward';id:string;lazy?:boolean}) {
  const {can}=useRBAC(); const user=useAdminAuthStore(s=>s.admin?.userId||'unauthenticated'); const [requested,setRequested]=useState(!lazy); const allowed=can('seasons.view');
  const query=useQuery({queryKey:['admin','seasons','v2',user,'dependency-impact',kind,id],queryFn:()=>rpcWithSchema('admin_season_dependency_impact_v2',{kind,id},seasonDependencyImpactSchema),enabled:!!id&&allowed&&requested,retry:false,staleTime:30_000});
  if(!allowed||!id)return null;
  return <aside className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm space-y-2" aria-label="Published season dependencies"><div className="flex flex-wrap items-center justify-between gap-2"><strong>Published season dependencies</strong><Button type="button" variant="secondary" size="sm" disabled={query.isFetching} onClick={()=>{if(!requested)setRequested(true);else void query.refetch();}}>{query.isFetching?'Checking…':requested?'Refresh impact':'Check season references'}</Button></div>{query.error&&<p data-feedback="notice" role="alert" className="text-red-800">Season impact could not be loaded. Save-time dependency checks remain authoritative.</p>}{query.data&&<>{query.data.total>query.data.references.length&&<p className="text-slate-600">Showing {query.data.references.length} of {query.data.total} season references.</p>}<p className={query.data.blocked?'text-amber-900':'text-slate-700'}>{query.data.message}</p>{query.data.references.length>0?<ul className="space-y-2">{query.data.references.map(s=><li key={s.seasonId} className="border-t border-slate-200 pt-2"><Link className="text-primary-700 underline underline-offset-2" to={`/seasons?season=${encodeURIComponent(s.seasonId)}&tab=rules`}>{s.name.en} · #{s.seasonNumber}</Link><p className="text-xs mt-1 text-slate-600">{s.state} · frozen rules revision {s.rulesRevision}{s.admissionsPaused?' · admissions paused':''}</p>{s.lockedFields.length>0&&<p className="text-xs mt-1">Protected fields: {s.lockedFields.join(', ')}</p>}</li>)}</ul>:<p className="text-slate-600">No published season references were returned for this item.</p>}</>}</aside>;
}
