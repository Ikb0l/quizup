import { getErrorMessage } from '../../lib/errors';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Input, Select } from '../../components/ui';
import { getSelectionReadiness, saveSelectionPolicy, type SelectionPolicy } from './selectionApi';

function PolicyEditor({ policy, expectedPolicy }: { policy: SelectionPolicy; expectedPolicy: Record<string, unknown> | null }) {
  const [draft, setDraft] = useState(policy);
  const client = useQueryClient();
  const save = useMutation({ mutationFn: () => saveSelectionPolicy(draft, expectedPolicy),
    onSuccess: () => client.invalidateQueries({ queryKey: ['admin', 'question-selection'] }) });
  return <form className="mt-5 space-y-4 border-t pt-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
    <p className="text-sm text-slate-600">These settings apply to newly created matches. Running games retain their selection.</p>
    <div className="grid gap-4 sm:grid-cols-3">
      <label className="workspace-field"><span>Selection engine</span><Select value={draft.version} onChange={e => setDraft({ ...draft, version: Number(e.target.value) as 1 | 2 })}>
        <option value={2}>Fair selection</option><option value={1}>Legacy selection (rollback)</option></Select></label>
      <label className="workspace-field"><span>Recent games to consider</span><Input type="number" min={1} max={50} required value={draft.historyGames} onChange={e => setDraft({ ...draft, historyGames: Number(e.target.value) })} /></label>
      <label className="workspace-field"><span>History limit per player and topic</span><Input type="number" min={50} max={3000} required value={draft.maxHistoryQuestions} onChange={e => setDraft({ ...draft, maxHistoryQuestions: Number(e.target.value) })} /></label>
      {['Easy', 'Medium', 'Hard'].map((label, i) => <label key={label} className="workspace-field"><span>{label} question weight</span><Input type="number" min={0} max={100} required value={draft.difficultyWeights[i]} onChange={e => setDraft({ ...draft, difficultyWeights: draft.difficultyWeights.map((n, j) => i === j ? Number(e.target.value) : n) })} /></label>)}
      <label className="workspace-field"><span>When difficulty buckets are short</span><Select value={draft.shortage} onChange={e => setDraft({ ...draft, shortage: e.target.value as SelectionPolicy['shortage'] })}>
        <option value="fresh_first">Prefer fresh questions</option><option value="difficulty_first">Prefer the difficulty mix</option></Select></label>
      <label className="workspace-field"><span>If history cannot be read</span><Select value={draft.historyFailure} onChange={e => setDraft({ ...draft, historyFailure: e.target.value as SelectionPolicy['historyFailure'] })}>
        <option value="allow">Allow selection and record the failure</option><option value="reject">Require a retry before starting</option></Select></label>
    </div>
    {save.error && <p data-feedback="notice" role="alert" className="text-red-700">{getErrorMessage(save.error, "Couldn’t load selection settings. Refresh to try again.")}</p>}
    {save.isSuccess && <p role="status">Selection settings saved.</p>}
    <Button type="submit" disabled={save.isPending || draft.difficultyWeights.every(n => n === 0)}>{save.isPending ? 'Saving…' : 'Save selection settings'}</Button>
  </form>;
}

export function SelectionReadiness({ category, canUpdate }: { category?: string; canUpdate: boolean }) {
  const [open, setOpen] = useState(false);
  const query = useQuery({ queryKey: ['admin', 'question-selection', category || 'all'], queryFn: () => getSelectionReadiness(category), enabled: open, staleTime: 15000 });
  const data = query.data;
  return <details className="rounded-xl border border-slate-200 bg-white p-4" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Question bank readiness and selection</summary>
    {query.isLoading && <p className="mt-4" role="status">Checking question banks…</p>}
    {query.error && <p className="mt-4 text-red-700" data-feedback="notice" role="alert">{getErrorMessage(query.error, "Couldn’t load selection settings. Refresh to try again.")}</p>}
    {data && <>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-slate-600">Engine: {data.policy.version === 2 ? 'Fair selection' : 'Legacy'}. Difficulty counts are easy / medium / hard.</p><Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh readiness</Button></div>
      <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="py-2 pr-3">Topic</th><th className="pr-3">Usable / active</th><th className="pr-3">Difficulty</th><th className="pr-3">Match readiness</th><th>History capacity</th></tr></thead>
        <tbody>{data.topics.map(t => <tr key={t.category} className="border-b align-top"><td className="py-3 pr-3 font-medium">{t.name}</td><td className="pr-3">{t.unique} / {t.active}{!!(t.invalid || t.duplicates) && <small className="block text-amber-800">{t.invalid} invalid · {t.duplicates} extra copies</small>}</td><td className="pr-3">{t.difficulty.join(' / ')}{!t.difficultyReady && <small className="block text-amber-800">Target {t.target.join(' / ')} needs fallback</small>}</td><td className="pr-3">{t.ready ? `${t.regulation} questions ready` : 'More valid questions needed'}<small className="block text-slate-500">{t.overtimeReady ? 'Overtime available' : 'Overtime capacity insufficient'}</small></td><td>{t.historyQuestions} recent questions each<small className={t.freshCapacity ? 'block text-slate-500' : 'block text-amber-800'}>{t.freshCapacity ? 'Capacity covers two full histories' : 'Older questions may need to return'}</small></td></tr>)}</tbody></table></div>
      <p className="mt-4 text-sm text-slate-600">Latest {data.recent.samples} completed selections (up to 1,000): {data.recent.relaxed} reused recent questions in the selected pool, {data.recent.degraded} had unavailable history, {data.recent.shortages} changed the difficulty mix. {data.recent.covered} current playable question identities were shown. Selected pools include overtime reserves.</p>
      {canUpdate && <PolicyEditor key={JSON.stringify(data.expectedPolicy)} policy={data.policy} expectedPolicy={data.expectedPolicy} />}
    </>}
  </details>;
}
