import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Modal from '../../components/Modal';
import { Button, Input, Select } from '../../components/ui';
import { getErrorMessage } from '../../lib/errors';
import { toastSuccess } from '../../lib/toast';
import { previewTopicDeletion, deleteTopicQuestions } from './topicDeletionApi';

type Topic = { id: string; categoryKey: string; name: string; parentId?: string };
export function DeleteTopicQuestions({ categories, initialCategory, onClose, onDeleted }: {
  categories: Topic[]; initialCategory: string; onClose: () => void; onDeleted: () => void;
}) {
  const [category, setCategory] = useState(initialCategory === 'all' ? '' : initialCategory);
  const [includeSubtopics, setIncludeSubtopics] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const operation = useRef({ payload: '', id: '' });
  const cancel = useRef<HTMLButtonElement>(null);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['admin', 'topic-deletion-review', category, includeSubtopics],
    queryFn: () => previewTopicDeletion(category, includeSubtopics), enabled: !!category,
    staleTime: Infinity, gcTime: 0, retry: false, refetchOnWindowFocus: false,
  });
  const review = query.data;
  const selected = categories.find(topic => topic.categoryKey === category);
  const hasChildren = !!selected && categories.some(topic => topic.parentId === selected.id);
  const ready = !!review && review.activeCount > 0 && confirmation === review.name && !query.isFetching && !query.error;
  function resetReview() { setConfirmation(''); setError(''); }
  async function remove() {
    if (!ready || !review || inFlight.current) return;
    const payload = JSON.stringify([category, includeSubtopics, review.revision, confirmation]);
    if (operation.current.payload !== payload) operation.current = { payload, id: crypto.randomUUID() };
    inFlight.current = true; setBusy(true); setError('');
    try {
      const result = await deleteTopicQuestions(review, confirmation, operation.current.id);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['admin', 'questions'] }),
        client.invalidateQueries({ queryKey: ['admin', 'categories'] }),
        client.invalidateQueries({ queryKey: ['admin', 'question-selection'] }),
        client.invalidateQueries({ queryKey: ['admin', 'question-bank-activation'] }),
      ]);
      toastSuccess(`${result.deletedCount.toLocaleString()} questions deleted from ${review.name}.`);
      onDeleted(); onClose();
    } catch (e) { setError(getErrorMessage(e)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <Modal open onClose={() => { if (!inFlight.current) onClose(); }} ariaLabel="Delete all questions in a topic" initialFocusRef={cancel}>
    <section className="w-full max-w-xl max-h-[85dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-[#fff] p-5 shadow-2xl sm:p-6">
      <h2 className="text-xl font-bold">Delete all questions in a topic</h2>
      <p className="mt-2 text-sm text-slate-600">Remove every active question across all pages. Search, difficulty and question-type filters do not limit this action.</p>
      <label className="mt-5 block text-sm font-semibold" htmlFor="delete-topic">Topic</label>
      <Select id="delete-topic" className="mt-2 w-full" value={category} disabled={busy} onChange={e => {
        setCategory(e.target.value); setIncludeSubtopics(false); resetReview();
      }}>
        <option value="">Choose a topic</option>
        {categories.map(topic => <option key={topic.id} value={topic.categoryKey}>{topic.name} ({topic.categoryKey})</option>)}
      </Select>
      {hasChildren && <label className="my-3 flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" checked={includeSubtopics} disabled={busy} onChange={e => { setIncludeSubtopics(e.target.checked); resetReview(); }} />
        Include all subtopics
      </label>}
      {query.isFetching && <p className="mt-4" role="status">Counting all questions…</p>}
      {query.error && <p className="mt-4 text-red-700" data-feedback="notice" role="alert">{getErrorMessage(query.error)}</p>}
      {review && !query.isFetching && <div className="mt-4 space-y-3">
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-950">
          <p className="font-semibold">{review.activeCount.toLocaleString()} active questions in {review.name}</p>
          <p className="mt-1 text-sm">{includeSubtopics ? 'Includes the subtopics listed below.' : 'Subtopics are not included.'}</p>
          {includeSubtopics && <ul className="mt-2 max-h-36 overflow-y-auto text-sm">{review.topics.map(topic => <li key={topic.category}>{topic.name}: {topic.activeCount.toLocaleString()}</li>)}</ul>}
        </div>
        <p className="text-sm text-slate-600">Questions will become inactive, just like the existing Delete action. Restore them using “Show inactive” and “Restore selected”. Drafts, saved match history and frozen tournament questions are kept.</p>
        <p className="text-sm text-slate-600">{review.inactiveCount.toLocaleString()} already inactive questions will stay unchanged. New games need enough active questions; import replacements when you’re ready.</p>
        {review.activeCount > 0 ? <label className="block text-sm font-semibold">
          Type “{review.name}” to confirm
          <Input className="mt-2 w-full" value={confirmation} disabled={busy} autoComplete="off" onChange={e => setConfirmation(e.target.value)} />
        </label> : <p role="status" className="font-semibold">There are no active questions to delete in this scope.</p>}
      </div>}
      {error && <p data-feedback="notice" role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button ref={cancel} variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button variant="secondary" disabled={busy || query.isFetching || !category} onClick={() => { resetReview(); void query.refetch(); }}>Refresh review</Button>
        <Button variant="danger" disabled={!ready || busy} loading={busy} onClick={() => void remove()}>
          {busy ? 'Deleting…' : `Delete all${review ? ` ${review.activeCount.toLocaleString()}` : ''} questions`}
        </Button>
      </div>
    </section>
  </Modal>;
}
