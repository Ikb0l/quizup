import { getErrorMessage } from '../../lib/errors';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import adminNakama from '../../lib/nakama';
import { Button } from '../ui';

type QualificationResponse = {
  snapshots:Array<{version:number;scheduled_at:string;captured_at:string;candidate_count:number;finalized_at:string|null}>;
  qualifiers:Array<{userId:string;displayName:string;rank:number;rating:number;games:number;wins:number;distinctOpponents:number;status:string;checkedInAt:string|null}>;
  delivery:{total:number;delivered:number;pending:number;failed:number;telegram_sent:number;telegram_pending:number;telegram_uncertain:number};
};
export default function TournamentQualification({tournamentId,canManage}:{tournamentId:string;canManage:boolean}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const query=useQuery({queryKey:['admin','qualification',tournamentId],queryFn:()=>adminNakama.rpc<QualificationResponse>('admin_tournament_qualification',{tournamentId}),refetchInterval:30000});
  async function act(action:string){setBusy(true);setError('');try{await adminNakama.rpc('admin_tournament_qualification',{tournamentId,action});await query.refetch();}catch(e){setError(getErrorMessage(e, "Change unconfirmed. Refresh qualification before trying again."));}finally{setBusy(false);}}
  const snapshot=query.data?.snapshots[0];
  return <section className="workspace-section">
    <h2>Qualification and check-in</h2>
    {error && <p data-feedback="notice" role="alert">{error}</p>}
    {query.error && <p data-feedback="notice" role="alert">{getErrorMessage(query.error, "Couldn’t load qualification. Refresh to try again.")}</p>}
    {snapshot?<p>Snapshot v{snapshot.version}: {new Date(snapshot.captured_at).toLocaleString()} · {snapshot.candidate_count} eligible accounts. Scheduled: {new Date(snapshot.scheduled_at).toLocaleString()}. {snapshot.finalized_at?'Check-in finalized.':'Check-in awaits its published deadline.'}</p>:<p>The ordered qualification list will be captured at the scheduled cutoff. A delayed job records its actual database snapshot time.</p>}
    {query.data && <p className="text-sm text-slate-500">Inbox notices: {query.data.delivery.delivered || 0} delivered, {query.data.delivery.pending || 0} pending, {query.data.delivery.failed || 0} failed. Telegram: {query.data.delivery.telegram_sent || 0} delivered, {query.data.delivery.telegram_pending || 0} pending, {query.data.delivery.telegram_uncertain || 0} uncertain (not resent automatically).</p>}
    {canManage && <div className="flex flex-wrap gap-2 my-3"><Button variant="secondary" disabled={busy} onClick={()=>void act('snapshot')}>Run due snapshot</Button><Button variant="secondary" disabled={busy} onClick={()=>void act('finalize')}>Finalize due check-in</Button><Button variant="secondary" disabled={busy} onClick={()=>void act('retry_notifications')}>Retry notices</Button></div>}
    {!!query.data?.qualifiers.length && <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr>{['Rank','Player','Rating','Games / opponents / wins','Place','Check-in'].map(label=><th className="text-left px-3 py-2" key={label}>{label}</th>)}</tr></thead><tbody>{query.data.qualifiers.map(q=><tr key={q.userId}><td className="px-3 py-2">{q.rank}</td><td>{q.displayName || q.userId}</td><td>{q.rating}</td><td>{q.games} / {q.distinctOpponents} / {q.wins}</td><td>{q.status}</td><td>{q.checkedInAt?'Confirmed':'Awaiting player'}</td></tr>)}</tbody></table></div>}
  </section>;
}
