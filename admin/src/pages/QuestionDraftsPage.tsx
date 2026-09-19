import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  listDrafts,
  discardDraft,
  type QuestionDraft,
} from '../domains/questions/workspaceApi';
import { Button, PageHeader } from '../components/ui';
import { confirmAction } from '../lib/confirm';

export default function QuestionDraftsPage() {
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const drafts = useQuery({
    queryKey: ['admin', 'questionDrafts'],
    queryFn: listDrafts,
  });
  async function discard(draft: QuestionDraft) {
    if (
      !(await confirmAction({
        title: 'Discard this draft?',
        message: 'The published question and its history will be retained.',
        confirmLabel: 'Discard draft',
      }))
    )
      return;
    setBusy(draft.id);
    setError('');
    try {
      await discardDraft(draft);
      await queryClient.invalidateQueries({
        queryKey: ['admin', 'questionDrafts'],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="page-shell">
      <PageHeader
        title="My question drafts"
        subtitle="Private work that has not been published."
        actions={
          <Link className="btn btn-secondary" to="/questions">
            Question library
          </Link>
        }
      />
      {(error || drafts.error) && (
        <p role="alert" className="workspace-alert">
          {error || drafts.error?.message}
        </p>
      )}
      {drafts.isLoading ? (
        <p>Loading drafts…</p>
      ) : !drafts.data?.length ? (
        <p className="text-slate-600 py-8">
          No saved drafts.{' '}
          <Link className="underline" to="/questions/new">
            Write a question
          </Link>
        </p>
      ) : (
        <div className="divide-y border-y">
          {drafts.data.map((draft) => (
            <article
              className="flex flex-wrap justify-between items-center gap-4 py-5"
              key={draft.id}
            >
              <div className="min-w-0 flex-1">
                <Link
                  className="font-semibold"
                  to={
                    '/questions/' +
                    (draft.question_id || 'new') +
                    '?draft=' +
                    draft.id
                  }
                >
                  {String(draft.content.questionText || 'Untitled question')}
                </Link>
                <p className="mt-2 text-sm text-slate-500">
                  {String(draft.content.category || 'Topic not selected')} ·
                  Saved {new Date(draft.updated_at).toLocaleString()} · draft
                  revision {draft.revision}
                </p>
              </div>
              <Button
                variant="secondary"
                disabled={!!busy}
                onClick={() => void discard(draft)}
              >
                Discard
              </Button>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
