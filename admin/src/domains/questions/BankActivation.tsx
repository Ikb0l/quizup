import { getErrorMessage } from '../../lib/errors';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { activateQuestionBank, getActivationPreview } from './selectionApi';

export function BankActivation({ id, canUpdate }: { id: string; canUpdate: boolean }) {
  const query = useQuery({ queryKey: ['admin', 'question-bank-activation', id], queryFn: () => getActivationPreview(id) });
  const client = useQueryClient();
  const operation = useRef({ action: '', id: crypto.randomUUID() });
  const [reviewed, setReviewed] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const data = query.data;
  async function apply() {
    if (!data || data.scopeChanged) return;
    const action = JSON.stringify({ revisions: data.revisions, restore: data.activated });
    if (operation.current.action !== action) operation.current = { action, id: crypto.randomUUID() };
    setBusy(true); setError('');
    try {
      await activateQuestionBank(id, data.revisions, data.activated, operation.current.id);
      setReviewed(false);
      await Promise.all([query.refetch(), client.invalidateQueries({ queryKey: ['admin', 'questions'] }), client.invalidateQueries({ queryKey: ['admin', 'question-selection'] })]);
    } catch (e) { setError(getErrorMessage(e, 'Unable to change the active bank')); }
    finally { setBusy(false); }
  }
  return <section className="workspace-section border border-slate-200 rounded-xl p-5">
    <h2>{data?.restored ? 'Previous bank restored' : data?.activated ? 'Replacement bank is active' : 'Review staged collection'}</h2>
    {query.isLoading && <p role="status">Checking collection…</p>}
    {(query.error || error) && <p data-feedback="notice" role="alert" className="text-red-700">{error || (query.error ? getErrorMessage(query.error, "Couldn’t load this information. Refresh to try again.") : null)}</p>}
    {data && <><p className="my-3 text-sm text-slate-600">Activating this collection archives the active questions in its topics. Existing matches, tournament snapshots and reviews retain their content.</p>
      <ul className="space-y-2">{data.topics.map(t => <li key={t.category}>{t.category}: {t.current} currently active → {t.staged} staged questions. Minimum {t.required}.{t.invalid > 0 && ` ${t.invalid} invalid.`}</li>)}</ul>
      {data.scopeChanged && <p data-feedback="notice" role="alert" className="mt-3 text-red-700">Some staged questions were moved to another topic. Move them back or create a new staged import before changing the active bank.</p>}
      {!data.restored && canUpdate && <><label className="my-4 flex gap-2 text-sm"><input type="checkbox" checked={reviewed} onChange={e => setReviewed(e.target.checked)} />I reviewed the affected topics and question counts.</label>
        <div className="flex flex-wrap gap-3"><Button disabled={busy || !reviewed || data.scopeChanged || (!data.activated && !data.ready)} onClick={() => void apply()}>{busy ? 'Applying…' : data.activated ? 'Restore previous active bank' : 'Activate replacement bank'}</Button><Button variant="secondary" disabled={busy || query.isFetching} onClick={() => { setReviewed(false); void query.refetch(); }}>Refresh review</Button></div></>}
    </>}
  </section>;
}
