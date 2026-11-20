import { getErrorMessage } from '../lib/errors';
import { QuestionWorkspaceNav } from '../domains/questions/QuestionWorkspaceNav';
import { useRBAC } from '../hooks/useRBAC';
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  listDraftPage,
  discardDraft,
  type QuestionDraft,
} from '../domains/questions/workspaceApi';
import { Button, PageHeader } from '../components/ui';
import { confirmAction } from '../lib/confirm';

export default function QuestionDraftsPage() {
  const queryClient = useQueryClient();
  const { can } = useRBAC();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const drafts = useInfiniteQuery({
    queryKey: ['admin', 'questionDrafts'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => listDraftPage(pageParam),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
  const draftRows = drafts.data?.pages.flatMap((page) => page.items) || [];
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
      setError(getErrorMessage(e, "Change unconfirmed. Refresh question drafts before trying again."));
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="page-shell content-drafts">
      <PageHeader
        title="My question drafts"
        subtitle="Write and refine questions before publishing."
        actions={can('questions.create') ? <Link className="btn btn-primary" to="/questions/new">+ New question</Link> : undefined}
      />
      <QuestionWorkspaceNav />
      {(error || drafts.error) && (
        <p data-feedback="notice" role="alert" className="workspace-alert">{error || (drafts.error ? getErrorMessage(drafts.error, "Couldn’t load question drafts. Refresh to try again.") : null)}</p>
      )}
      {drafts.isLoading ? (
        <p role="status">Loading drafts…</p>
      ) : !draftRows.length ? (
        <div className="content-empty">
          <h2>Your next question starts here</h2>
          <p>Saved drafts are private until you publish them.</p>
          {can('questions.create') && <Link className="btn btn-primary" to="/questions/new">Write a question →</Link>}
        </div>
      ) : (
        <section aria-label="Saved question drafts">
          <div className="content-drafts__row content-drafts__head" aria-hidden="true">
            <span>Question</span><span>Topic</span><span>Last saved</span><span>Actions</span>
          </div>
          {draftRows.map((draft) => {
            const editLink = '/questions/' + (draft.question_id || 'new') + '?draft=' + draft.id;
            return <article className="content-drafts__row" key={draft.id}>
              <div className="min-w-0">
                <Link className="content-drafts__title" to={editLink}>
                  {String(draft.content.questionText || 'Untitled question')}
                </Link>
                <p className="content-drafts__meta mt-1">{draft.question_id ? 'Changes to a published question' : 'New question'} · Draft revision {draft.revision}</p>
              </div>
              <p className="content-drafts__meta">{String(draft.content.category || 'Topic not selected').replace(/_/g, ' ')}</p>
              <time className="content-drafts__meta" dateTime={draft.updated_at}>{new Date(draft.updated_at).toLocaleString()}</time>
              <div className="content-drafts__actions">
                <Link to={editLink}>Continue →</Link>
                <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void discard(draft)}>Discard</Button>
              </div>
            </article>;
          })}
          {drafts.hasNextPage && <Button className="mt-5" variant="secondary" disabled={drafts.isFetchingNextPage}
            onClick={() => void drafts.fetchNextPage()}>
            {drafts.isFetchingNextPage ? 'Loading…' : 'Load more drafts'}
          </Button>}
        </section>
      )}
    </div>
  );
}
