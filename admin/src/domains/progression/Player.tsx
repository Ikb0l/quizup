import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { fetchUsers } from '../users/api';
import { useDebounce } from '../../hooks/useDebounce';
import { useProgressionPlayer } from './api';
import { Card, Details, ErrorBanner, ReceiptView, Stat, buttonClass, inputClass, secondaryClass } from './components';
import Correction from './Correction';
import type { Receipt } from './contracts';

export default function ProgressionPlayer({ canCorrect }: { canCorrect: boolean }) {
  const [params, setParams] = useSearchParams();
  const userId = params.get('userId') || '';
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [cursor, setCursor] = useState<string>();
  const [correction, setCorrection] = useState<Receipt | 'grant' | null>(null);
  const users = useQuery({ queryKey: ['admin', 'progression', 'search', debouncedSearch], queryFn: () => fetchUsers({ search: debouncedSearch, limit: 10 }), enabled: debouncedSearch.trim().length > 1 });
  const player = useProgressionPlayer(userId, cursor);
  function inspect(id: string) { setCursor(undefined); setCorrection(null); const next = new URLSearchParams(params); next.set('userId', id); setParams(next); setSearch(''); }
  return <div className="space-y-6"><Card title="Find a player">
    <label className="block text-sm font-medium">Player name, username or ID<input className={`${inputClass} mt-1`} value={search} placeholder="Search existing players" onChange={e => setSearch(e.target.value)} /></label>
    <ErrorBanner error={users.error} />{users.isFetching && <p role="status" className="text-sm">Searching…</p>}
    {debouncedSearch.length > 1 && users.data?.items.length === 0 && <p className="text-sm text-slate-500">No matching players.</p>}
    {search.length > 1 && users.data?.items.map(u => <button key={u.userId} onClick={() => inspect(u.userId)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-left text-sm hover:bg-slate-50"><strong>{u.displayName || u.username}</strong><span className="break-all text-xs text-slate-500">{u.userId}</span></button>)}
  </Card><ErrorBanner error={player.error} />
    {player.isLoading && userId && <p role="status">Loading player progression…</p>}
    {player.data && <><Card title={player.data.user.displayName}><p className="break-all text-xs text-slate-500">{userId} · Epoch {player.data.snapshot.epochId} · Revision {player.data.snapshot.revision}</p>
      <div className="grid gap-3 sm:grid-cols-4"><Stat label="Overall XP" value={player.data.snapshot.overall.xp} /><Stat label="Level" value={player.data.snapshot.overall.level} /><Stat label="State" value={player.data.snapshot.status.replaceAll('_', ' ')} /><Stat label="Pending sources" value={player.data.snapshot.pendingCount} /></div>
      <Details value={player.data.snapshot.selections} /><div className="flex gap-3"><button className={secondaryClass} onClick={() => void player.refetch()} disabled={player.isFetching}>Refresh player</button>{canCorrect && <button className={buttonClass} onClick={() => setCorrection('grant')}>Preview exceptional grant</button>}</div>
    </Card><Card title="Topic progression">{player.data.topics.length ? <div className="grid gap-3 sm:grid-cols-2">{player.data.topics.map(t => <div key={t.topicId} className="rounded-lg border border-slate-200 p-3"><strong>{t.name}</strong>{t.archived && <span className="ml-2 text-xs">Archived</span>}<p className="text-sm">Level {t.progress.level} · {t.progress.xp.toLocaleString()} XP</p></div>)}</div> : <p className="text-sm text-slate-500">No topic XP has been recorded.</p>}</Card>
      <Card title="Verified counters"><Details value={player.data.snapshot.counters} /></Card>
      <Card title="Achievements and owned rewards"><div className="grid gap-4 sm:grid-cols-2"><div><h3 className="mb-2 font-medium">Achievements</h3>{player.data.achievements.map(a => <p key={a.id} className="py-1 text-sm">{a.earned ? '✓ Earned' : `${a.progress} / ${a.threshold}`} · {a.name.en}</p>)}</div><div><h3 className="mb-2 font-medium">Owned rewards</h3>{player.data.rewards.filter(r => r.owned).map(r => <p key={r.instanceId} className="py-1 text-sm">{r.name.en.replaceAll('{Topic}', r.topicName || 'Archived topic')} · {r.kind}{r.equipped ? ' · Equipped' : ''}</p>)}{!player.data.rewards.some(r => r.owned) && <p className="text-sm text-slate-500">No earned cosmetics yet.</p>}</div></div></Card>
      <Card title="Durable award receipts"><p className="text-sm text-slate-600">Receipts explain the frozen rules, component allocation and earned rewards for each source.</p>{player.data.receipts.items.length ? player.data.receipts.items.map(r => <ReceiptView key={r.sourceId || r.matchId} receipt={r} onCorrect={canCorrect && r.sourceId && r.status === 'applied' ? () => setCorrection(r) : undefined} />) : <p className="text-sm text-slate-500">No receipts on this page.</p>}<div className="flex gap-3">{cursor && <button className={secondaryClass} onClick={() => setCursor(undefined)}>Newest receipts</button>}{player.data.receipts.nextCursor && <button className={secondaryClass} onClick={() => setCursor(player.data?.receipts.nextCursor || undefined)}>Older receipts</button>}</div></Card>
      {correction && canCorrect && <Correction key={typeof correction === 'string' ? 'grant' : correction.sourceId} player={player.data} source={typeof correction === 'string' ? undefined : correction} onClose={() => setCorrection(null)} />}
    </>}
  </div>;
}
