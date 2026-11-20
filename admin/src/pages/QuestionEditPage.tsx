import { getErrorMessage, OperatorFeedback } from '../lib/errors';
import '../domains/questions/content-workspace.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useCategories } from '../hooks/useCategories';
import { useRBAC } from '../hooks/useRBAC';
import { useAdminAuthStore } from '../stores/authStore';
import { Button, Input, PageHeader, Select, Spinner } from '../components/ui';
import {
  useQuestionDetailQuery,
  fetchQuestionDetail,
} from '../domains/questions/api';
import {
  getDraft,
  getQuestionHistoryPage,
  saveDraft,
  publishDraft,
  type QuestionDraft,
} from '../domains/questions/workspaceApi';
import type {
  QuestionImage,
  QuestionContract,
} from '../domains/questions/contracts';
import { QuestionImageEditor } from '../domains/questions/QuestionImageEditor';
import { PlayerQuestionPreview } from '../domains/questions/PlayerQuestionPreview';

type Content = {
  familyKey: string; learningObjective: string; optionOrder: string;
  category: string;
  difficulty: string;
  questionType: string;
  questionText: string;
  passageText: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  sourceReference: string;
  image: QuestionImage | null;
  isActive: boolean;
};
function contentFrom(value: Record<string, unknown>): Content {
  return {
    familyKey: String(value.familyKey || value.family_key || ''),
    learningObjective: String(value.learningObjective || value.learning_objective || ''),
    optionOrder: String(value.optionOrder || value.option_order || 'shuffle'),
    category: String(value.category || ''),
    difficulty: String(value.difficulty || 'medium'),
    questionType: String(value.questionType || value.question_type || 'mcq'),
    questionText: String(value.questionText || value.question_text || ''),
    passageText: String(value.passageText || value.passage_text || ''),
    options: Array.isArray(value.options)
      ? value.options.map(String)
      : ['', '', '', ''],
    correctIndex: Number(value.correctIndex ?? value.correct_index ?? 0),
    explanation: String(value.explanation || ''),
    sourceReference: String(
      value.sourceReference || value.source_reference || ''
    ),
    image: (value.image as QuestionImage | null) || null,
    isActive:
      typeof value.isActive === 'boolean'
        ? value.isActive
        : value.is_active !== false,
  };
}
export default function QuestionEditPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const [initialDraftId] = useState(params.get('draft'));
  const question = useQuestionDetailQuery(id);
  const draft = useQuery({
    queryKey: ['admin', 'questionDraft', initialDraftId],
    queryFn: () => getDraft(initialDraftId!),
    enabled: !!initialDraftId,
    retry: false,
  });
  if ((id && question.isLoading) || (initialDraftId && draft.isLoading))
    return <Spinner />;
  if (question.error || draft.error)
    return (
      <div data-feedback="notice" role="alert" className="workspace-alert">
        {(question.error ? getErrorMessage(question.error, "Couldn’t load the question history. Refresh to try again.") : null) || (draft.error ? getErrorMessage(draft.error, "Couldn’t load the question history. Refresh to try again.") : null)}
        <Link className="block underline mt-3" to="/questions">
          Return to library
        </Link>
      </div>
    );
  return (
    <QuestionEditor
      key={id || initialDraftId || 'new'}
      question={question.data?.question}
      draft={draft.data}
    />
  );
}
function QuestionEditor({
  question,
  draft,
}: {
  question?: QuestionContract;
  draft?: QuestionDraft;
}) {
  const { categories } = useCategories();
  const { can } = useRBAC();
  const auth = useAdminAuthStore();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const queries = useQueryClient();
  const questionId = question?.id || draft?.question_id || undefined;
  const canEdit = can(questionId ? 'questions.update' : 'questions.create');
  const backupKey =
    'question-draft:' +
    auth.admin?.telegramId +
    ':' +
    (questionId || params.get('draft') || 'new');
  const [recovered] = useState(() => {
    try {
      return JSON.parse(sessionStorage.getItem(backupKey) || 'null') as {
        content: Content;
        baseRevision: number;
      } | null;
    } catch {
      return null;
    }
  });
  const [content, setContent] = useState<Content>(
    () =>
      recovered?.content ||
      contentFrom(
        draft?.content || (question as unknown as Record<string, unknown>) || {}
      )
  );
  const [baseRevision, setBaseRevision] = useState(
    recovered?.baseRevision || draft?.base_revision || question?.revision || 1
  );
  const [draftId] = useState(draft?.id || crypto.randomUUID());
  const draftRef = useRef<QuestionDraft | undefined>(draft);
  const [saved, setSaved] = useState(
    JSON.stringify(
      contentFrom(
        draft?.content || (question as unknown as Record<string, unknown>) || {}
      )
    )
  );
  const [status, setStatus] = useState(draft ? 'Saved draft' : '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [imageBusy, setImageBusy] = useState(false);
  const [layoutFit, setLayoutFit] = useState<{ token: string; issues: string[] } | null>(null);
  const [latest, setLatest] = useState<QuestionContract | null>(null);
  const [choices, setChoices] = useState<Record<string, 'mine' | 'latest'>>({});
  const [showHistory, setShowHistory] = useState(false);
  const history = useInfiniteQuery({
    queryKey: ['admin', 'questionHistory', questionId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => getQuestionHistoryPage(questionId!, pageParam),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !!questionId && showHistory,
  });
  const revisions = history.data?.pages.flatMap((page) => page.items) || [];
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const active = useRef(true);
  const serialized = JSON.stringify(content);
  const currentContent = useRef(serialized);
  currentContent.current = serialized;
  const dirty =
    serialized !== saved ||
    baseRevision !==
      (draftRef.current?.base_revision || question?.revision || 1);
  const preview = useMemo(() => ({ ...content }), [content]);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  useEffect(() => {
    try {
      if (dirty)
        sessionStorage.setItem(
          backupKey,
          JSON.stringify({ content, baseRevision })
        );
      else sessionStorage.removeItem(backupKey);
    } catch {
      /* Server drafts remain available when browser storage is full. */
    }
    const prevent = (event: BeforeUnloadEvent) => {
      if (dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirty, content, baseRevision, backupKey]);
  async function persist(
    snapshot = content,
    base = baseRevision
  ): Promise<QuestionDraft> {
    const run = async () => {
      const next = await saveDraft({
        id: draftId,
        questionId,
        expectedRevision: draftRef.current?.revision || 0,
        baseRevision: base,
        content: snapshot,
      });
      draftRef.current = next;
      if (active.current) {
        setSaved(JSON.stringify(snapshot));
        setStatus('Draft saved');
        const nextParams = new URLSearchParams(params);
        nextParams.set('draft', draftId);
        setParams(nextParams, { replace: true });
      }
      void queries.invalidateQueries({ queryKey: ['admin', 'questionDrafts'] });
      return next;
    };
    const pending = chain.current.then(run, run);
    chain.current = pending;
    return pending;
  }
  // Serialize saves so slow requests never race a newer draft revision.
  useEffect(() => {
    if (!dirty || !canEdit || busy || imageBusy) return;
    const timer = setTimeout(() => {
      setStatus('Saving draft…');
      void persist(content, baseRevision).catch((e) => {
        if (active.current) {
          setStatus('Draft not synced');
          setError(getErrorMessage(e, "Change unconfirmed. Refresh the question history before trying again."));
        }
      });
    }, 1000);
    return () => clearTimeout(timer);
    // persist deliberately uses refs for its revision and queue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serialized, baseRevision, dirty, canEdit, busy, imageBusy]);
  function update<K extends keyof Content>(key: K, value: Content[K]) {
    setContent((previous) => ({ ...previous, [key]: value }));
    setError('');
  }
  function changeType(type: string) {
    setContent((previous) => ({
      ...previous,
      questionType: type,
      options:
        type === 'true_false'
          ? ['True', 'False']
          : type === 'true_false_not_given'
            ? ['True', 'False', 'Not Given']
            : previous.questionType.startsWith('true_false')
              ? ['', '', '', '']
              : previous.options,
      correctIndex: 0,
    }));
  }
  async function save(publish: boolean) {
    const submittedContent = serialized;
    setBusy(true);
    setError('');
    try {
      if (publish && content.isActive && !content.passageText.trim() && (layoutFit?.token !== submittedContent || layoutFit.issues.length)) {
        throw new OperatorFeedback(layoutFit?.token === submittedContent ? layoutFit.issues.join(' ') : 'Wait for the player preview to check the question.');
      }
      const next = await persist();
      if (publish) {
        const result = await publishDraft(next);
        draftRef.current = result;
        try {
          const stored = sessionStorage.getItem(backupKey);
          if (stored) {
            const snapshot = JSON.parse(stored) as { content?: Content };
            if (JSON.stringify(snapshot.content) === submittedContent) sessionStorage.removeItem(backupKey);
          }
        } catch {
          /* Optional recovery storage. */
        }
        await queries.invalidateQueries({ queryKey: ['admin', 'questions'] });
        if (active.current && currentContent.current === submittedContent)
          navigate('/questions' + (params.get('return') || ''));
      }
    } catch (e) {
      if (active.current) setError(getErrorMessage(e, "Change unconfirmed. Refresh the question history before trying again."));
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function compare() {
    if (!questionId) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetchQuestionDetail(questionId);
      setLatest(response.question);
      setChoices({});
    } catch (e) {
      setError(getErrorMessage(e, "Change unconfirmed. Refresh the question history before trying again."));
    } finally {
      setBusy(false);
    }
  }
  const differences = latest
    ? (Object.keys(content) as Array<keyof Content>).filter(
        (key) =>
          JSON.stringify(content[key]) !==
          JSON.stringify(
            contentFrom(latest as unknown as Record<string, unknown>)[key]
          )
      )
    : [];
  function resolveConflict() {
    if (!latest) return;
    const remote = contentFrom(latest as unknown as Record<string, unknown>);
    const merged = { ...content };
    for (const key of differences) {
      if (choices[key] === 'latest')
        Object.assign(merged, { [key]: remote[key] });
    }
    setContent(merged);
    setBaseRevision(latest.revision);
    setLatest(null);
    setError('');
  }
  return (
    <div className="page-shell question-editor">
      <PageHeader
        title={questionId ? 'Edit question' : 'New question'}
        subtitle={
          questionId
            ? `Published revision ${question?.revision || baseRevision} · Changes stay in your draft until publication`
            : 'Write, preview and publish a new question.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link className="btn btn-secondary" to={'/questions' + (params.get('return') || '')}>Question library</Link>
            <Button type="button" variant="secondary" disabled={!canEdit || busy || imageBusy} onClick={() => void save(false)}>Save draft</Button>
            <Button type="submit" form="question-editor-form" disabled={!canEdit || busy || imageBusy || !!latest}>
              {questionId ? 'Publish changes' : 'Publish question'}
            </Button>
          </div>
        }
      />
      {status && <p role="status" className="text-xs text-slate-500">{busy ? 'Saving…' : status}</p>}
      {recovered && (
        <p className="text-sm text-amber-800">
          Recovered your unsaved changes from this tab.
        </p>
      )}
      {error && (
        <div data-feedback="notice" role="alert" className="workspace-alert">
          {error}
          {questionId && (
            <Button
              type="button"
              variant="secondary"
              className="mt-3"
              onClick={() => void compare()}
            >
              Compare with latest
            </Button>
          )}
        </div>
      )}
      {latest && (
        <section className="workspace-section">
          <h2>Review changes against revision {latest.revision}</h2>
          <p className="text-sm text-slate-600 mb-4">
            Choose which value to keep for each difference. Your draft remains
            safe until you publish.
          </p>
          {differences.map((key) => (
            <div
              key={key}
              className="grid sm:grid-cols-3 gap-3 border-b py-3 text-sm"
            >
              <strong>{key}</strong>
              <div>
                <p className="whitespace-pre-wrap break-words">
                  {JSON.stringify(content[key])}
                </p>
                <label>
                  <input
                    type="radio"
                    name={'resolve-' + key}
                    checked={choices[key] === 'mine'}
                    onChange={() => setChoices({ ...choices, [key]: 'mine' })}
                  />{' '}
                  Keep my draft
                </label>
              </div>
              <div>
                <p className="whitespace-pre-wrap break-words">
                  {JSON.stringify(
                    contentFrom(latest as unknown as Record<string, unknown>)[
                      key
                    ]
                  )}
                </p>
                <label>
                  <input
                    type="radio"
                    name={'resolve-' + key}
                    checked={choices[key] === 'latest'}
                    onChange={() => setChoices({ ...choices, [key]: 'latest' })}
                  />{' '}
                  Use latest
                </label>
              </div>
            </div>
          ))}
          <Button
            type="button"
            className="mt-4"
            disabled={differences.some((key) => !choices[key])}
            onClick={resolveConflict}
          >
            Apply reviewed choices
          </Button>
        </section>
      )}
      <div className="workspace-split">
        <form
          id="question-editor-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save(true);
          }}
        >
          <fieldset disabled={!canEdit || busy}>
            <section className="workspace-section">
              <h2>Question details</h2>
              <div className="grid sm:grid-cols-3 gap-4">
                <label className="workspace-field">
                  <span>Topic</span>
                  <Select
                    aria-label="Topic"
                    value={content.category}
                    onChange={(e) => update('category', e.target.value)}
                  >
                    <option value="">Select a topic</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.categoryKey}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="workspace-field">
                  <span>Difficulty</span>
                  <Select
                    aria-label="Difficulty"
                    value={content.difficulty}
                    onChange={(e) => update('difficulty', e.target.value)}
                  >
                    {['easy', 'medium', 'hard'].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </Select>
                </label>
                <label className="workspace-field">
                  <span>Question type</span>
                  <Select
                    aria-label="Question type"
                    value={content.questionType}
                    onChange={(e) => changeType(e.target.value)}
                  >
                    <option value="mcq">Multiple choice</option>
                    <option value="true_false">True / False</option>
                    <option value="true_false_not_given">
                      True / False / Not Given
                    </option>
                    <option value="heading_match">Heading match</option>
                  </Select>
                </label>
              </div>
              <label className="workspace-field">
                <span>Question text</span>
                <textarea
                  aria-label="Question text"
                  className="input"
                  rows={4}
                  maxLength={12000}
                  value={content.questionText}
                  onChange={(e) => update('questionText', e.target.value)}
                />
                <small>{content.questionText.trim().split(/\s+/).filter(Boolean).length} words · {Array.from(content.questionText).length} characters. Aim for 15 words / 90 characters; the phone preview checks the final fit.</small>
              </label>

            </section>
            <section className="workspace-section">
              <h2>Answers</h2>
              <p className="text-sm text-slate-500 mb-4">
                Select the correct answer. Keep each option concise; the player preview checks the final fit.
              </p>
              {content.options.map((option, index) => (
                <div className="question-editor__answer" data-correct={content.correctIndex === index} key={index}>
                  <input
                    aria-label={'Correct answer ' + (index + 1)}
                    type="radio"
                    name="correct-answer"
                    checked={content.correctIndex === index}
                    onChange={() => update('correctIndex', index)}
                  />
                  <Input
                    aria-label={'Answer ' + (index + 1)}
                    value={option}
                    readOnly={content.questionType.startsWith('true_false')}
                    onChange={(e) =>
                      update(
                        'options',
                        content.options.map((v, i) =>
                          i === index ? e.target.value : v
                        )
                      )
                    }
                  />
                  {!content.questionType.startsWith('true_false') &&
                    content.options.length > 2 && (
                      <button
                        type="button"
                        aria-label={'Remove answer ' + (index + 1)}
                        className="p-2 text-slate-500"
                        onClick={() =>
                          setContent((previous) => ({
                            ...previous,
                            options: previous.options.filter(
                              (_, i) => i !== index
                            ),
                            correctIndex:
                              previous.correctIndex === index
                                ? 0
                                : previous.correctIndex > index
                                  ? previous.correctIndex - 1
                                  : previous.correctIndex,
                          }))
                        }
                      >
                        ×
                      </button>
                    )}
                </div>
              ))}
              {!content.questionType.startsWith('true_false') &&
                content.options.length < 6 && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => update('options', [...content.options, ''])}
                  >
                    Add answer
                  </Button>
                )}
            </section>

            <section className="workspace-section">
              <h2>Explanation and source</h2>
              <label className="workspace-field">
                <span>Explanation</span>
                <textarea
                  className="input"
                  rows={3}
                  value={content.explanation}
                  onChange={(e) => update('explanation', e.target.value)}
                />
              </label>
              <label className="workspace-field">
                <span>Source reference</span>
                <Input
                  placeholder="Optional source or citation..."
                  value={content.sourceReference}
                  onChange={(e) => update('sourceReference', e.target.value)}
                />
              </label>
              <label className="flex gap-2 items-center text-sm">
                <input
                  type="checkbox"
                  checked={content.isActive}
                  onChange={(e) => update('isActive', e.target.checked)}
                />
                Available in games after publication
              </label>
            </section>
            <section className="workspace-section">
              <h2>Supporting material</h2>
              <label className="workspace-field">
                <span>Reading passage</span>
                <textarea
                  aria-label="Reading passage"
                  aria-describedby="passage-help"
                  className="input"
                  rows={5}
                  maxLength={60000}
                  value={content.passageText}
                  onChange={(e) => update('passageText', e.target.value)}
                />
                <small id="passage-help">
                  Optional. Paragraphs and line breaks are preserved.
                </small>
              </label>
              <QuestionImageEditor
                value={content.image}
                onChange={(value) => update('image', value)}
                onBusy={setImageBusy}
              />
            </section>
            <details className="question-editor__advanced"><summary>Selection and learning</summary>
            <section className="workspace-section">
              <label className="workspace-field"><span>Question family (optional)</span><Input maxLength={120} value={content.familyKey} onChange={e => update('familyKey', e.target.value)} placeholder="For example: present-perfect-experience" /><small>Use the same family for closely related variants to space them apart in a match.</small></label>
              <label className="workspace-field"><span>Learning objective (optional)</span><Input maxLength={300} value={content.learningObjective} onChange={e => update('learningObjective', e.target.value)} /></label>
              <label className="workspace-field"><span>Answer order</span><Select value={content.optionOrder} onChange={e => update('optionOrder', e.target.value)}><option value="shuffle">Shuffle choices for each match</option><option value="fixed">Keep the authored order</option></Select><small>Use fixed order when the wording refers to an option position.</small></label>
            </section>
            </details>
          </fieldset>
        </form>
        <PlayerQuestionPreview question={preview} onFit={setLayoutFit} />
      </div>
      {questionId && (
        <section className="workspace-section">
          <button
            type="button"
            className="text-sm font-semibold text-primary-700"
            onClick={() => setShowHistory((v) => !v)}
          >
            {showHistory ? 'Hide' : 'View'} revision history
          </button>
          {history.error && <p data-feedback="notice" role="alert">{getErrorMessage(history.error, "Couldn’t load the question history. Refresh to try again.")}</p>}
          {showHistory &&
            revisions.map((revision) => (
              <details key={revision.revision} className="py-4 border-b">
                <summary className="cursor-pointer">
                  Revision {revision.revision} ·{' '}
                  {new Date(revision.createdAt).toLocaleString()}
                </summary>
                <p className="my-3 whitespace-pre-wrap">
                  {String(revision.content.question_text || '')}
                </p>
                <Button
                  type="button"
                  disabled={!canEdit || busy}
                  variant="secondary"
                  onClick={() => setContent(contentFrom(revision.content))}
                >
                  Restore into draft
                </Button>
              </details>
            ))}
          {showHistory && history.hasNextPage && <Button type="button" variant="secondary"
            disabled={history.isFetchingNextPage} onClick={() => void history.fetchNextPage()}>
            {history.isFetchingNextPage ? 'Loading…' : 'Load older revisions'}
          </Button>}
        </section>
      )}
    </div>
  );
}
