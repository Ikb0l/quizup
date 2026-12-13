import { QuestionWorkspaceNav } from '../domains/questions/QuestionWorkspaceNav';
import { SelectionReadiness } from '../domains/questions/SelectionReadiness';
import { ActionMenu } from '../components/ui/ActionMenu';
import { DeleteTopicQuestions } from '../domains/questions/DeleteTopicQuestions';
import adminNakama from '../lib/nakama';
import { setQuestionPublication } from '../domains/questions/workspaceApi';
import { QuestionImagePreview } from '../domains/questions/QuestionImageEditor';
import type { QuestionImage } from '../domains/questions/contracts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  QUESTIONS_QUERY_KEY,
  deleteQuestion,
  exportQuestions,
  fetchQuestions,
  toggleQuestionStatus,
  useBulkDeleteQuestionsMutation,
  useQuestionsQuery,
} from '../domains/questions/api';
import type { QuestionContract } from '../domains/questions/contracts';
import { useRBAC } from '../hooks/useRBAC';
import { useCategories } from '../hooks/useCategories';
import type { QuestionType } from '../types';
import { getErrorMessage, OperatorFeedback } from '../lib/errors';
import { confirmAction } from '../lib/confirm';
import { toastError, toastSuccess } from '../lib/toast';
import Modal from '../components/Modal';
import SavedViewsToolbar from '../components/SavedViewsToolbar';
import {
  Button,
  DataTableShell,
  EmptyState,
  Input,
  PageHeader,
  Select,
  Spinner,
} from '../components/ui';

interface QuestionPreview {
  id: string;
  category: string;
  difficulty: 'easy' | 'medium' | 'hard';
  questionText: string;
  passageText?: string;
  image?: QuestionImage | null;
  options: string[];
  correctIndex: number;
  explanation?: string;
}

const QUESTION_TYPES: Array<{ type: QuestionType; label: string }> = [
  { type: 'mcq', label: 'Multiple choice' },
  { type: 'true_false', label: 'True / False' },
  { type: 'true_false_not_given', label: 'True / False / Not Given' },
  { type: 'heading_match', label: 'Match heading (choose)' },
];

const DIFFICULTIES = [
  { id: 'all', name: 'All Difficulties' },
  { id: 'easy', name: 'Easy' },
  { id: 'medium', name: 'Medium' },
  { id: 'hard', name: 'Hard' },
];

const PAGE_SIZE = 20;
const PREVIEW_FETCH_LIMIT = 50;
const PREVIEW_QUESTION_COUNT = 7;
const shuffleArray = <T,>(items: T[]): T[] => {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = result[i];
    result[i] = result[j];
    result[j] = temp;
  }
  return result;
};

const randomizePreviewQuestion = (question: QuestionContract): QuestionPreview => {
  const options = Array.isArray(question.options) ? question.options.slice() : [];
  const indices = options.map((_, index) => index);
  const shuffledIndices = question.optionOrder === 'fixed' ? indices : shuffleArray(indices);

  const shuffledOptions: string[] = [];
  let newCorrectIndex = -1;

  for (let i = 0; i < shuffledIndices.length; i += 1) {
    const originalIndex = shuffledIndices[i];
    shuffledOptions.push(options[originalIndex]);
    if (originalIndex === question.correctIndex) {
      newCorrectIndex = i;
    }
  }

  return {
    id: question.id,
    category: question.category,
    difficulty: question.difficulty,
    questionText: question.questionText,
    passageText: question.passageText,
    image: question.image,
    options: shuffledOptions.length > 0 ? shuffledOptions : options,
    correctIndex: newCorrectIndex >= 0 ? newCorrectIndex : question.correctIndex,
    explanation: question.explanation || undefined,
  };
};

function parsePositiveInt(value: string | null, fallback: number) {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export default function QuestionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { canPerform, can, isSuperAdmin } = useRBAC();
  const { categories, isLoading: categoriesLoading } = useCategories();

  const page = parsePositiveInt(searchParams.get('page'), 1);
  const category = searchParams.get('category') || 'all';
  const difficulty = searchParams.get('difficulty') || 'all';
  const questionType = searchParams.get('questionType') || 'all';
  const search = searchParams.get('search') || '';
  const showInactive = searchParams.get('showInactive') === '1';
  const sortBy = searchParams.get('sortBy') || 'createdAt';
  const sortOrder = searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc';

  const { data, isLoading, error, refetch, isFetching, isPlaceholderData } = useQuestionsQuery({
    page,
    pageSize: PAGE_SIZE,
    category: category === 'all' ? undefined : category,
    difficulty: difficulty === 'all' ? undefined : difficulty,
    questionType: questionType === 'all' ? undefined : questionType,
    search: search || undefined,
    showInactive,
    sortBy,
    sortOrder,
  });

  // A placeholder belongs to a different page or filter. It must never be actionable.
  const questions = isPlaceholderData || error ? [] : data?.items || [];
  const selectionScope = searchParams.toString();
  const total = data?.total || 0;
  const totalPages = Math.max(1, data?.totalPages || Math.ceil(total / PAGE_SIZE) || 1);
  const activeFilterCount = [category !== 'all', difficulty !== 'all', questionType !== 'all', Boolean(search), showInactive].filter(Boolean).length;

  const [searchDraft, setSearchDraft] = useState(search);
  const [listError, setListError] = useState<string | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [previewCategory, setPreviewCategory] = useState('');
  const [previewQuestions, setPreviewQuestions] = useState<QuestionPreview[]>([]);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [selection, setSelection] = useState({ scope: selectionScope, ids: new Set<string>() });
  const setSelectedQuestionIds = (ids: Set<string>) => setSelection({ scope: selectionScope, ids });
  const selectedQuestionIds = new Set(questions
    .filter(question => selection.scope === selectionScope && selection.ids.has(question.id))
    .map(question => question.id));
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [showTopicDeletion, setShowTopicDeletion] = useState(false);
  const bulkDeleteQuestionsMutation = useBulkDeleteQuestionsMutation();

  const canCreate = can('questions.create');
  const canUpdate = can('questions.update');
  const canDelete = isSuperAdmin && canPerform('delete_question');
  const canImport = can('questions.import');
  const canExport = can('questions.export');

  const selectedCount = selectedQuestionIds.size;
  const isAllSelectedOnPage = questions.length > 0 && selectedCount === questions.length;
  const isSomeSelectedOnPage = selectedCount > 0 && !isAllSelectedOnPage;

  // The confirmation dialog lives outside this component and can outlive
  // the selection, a permission change or even this page.
  const deletionVersion = useRef(0);
  useLayoutEffect(() => () => { deletionVersion.current++; }, [
    selectionScope, selection, data, error, isPlaceholderData, canDelete,
  ]);

  useEffect(() => {
    setSearchDraft(search);
  }, [search]);

  useEffect(() => {
    setSelection({ scope: selectionScope, ids: new Set() });
    setListError(null);
  }, [selectionScope]);

  useEffect(() => {
    if (data && !isFetching && !error && page > totalPages) {
      const next = new URLSearchParams(searchParams);
      if (totalPages <= 1) {
        next.delete('page');
      } else {
        next.set('page', String(totalPages));
      }
      setSearchParams(next);
    }
  }, [data, error, isFetching, page, searchParams, setSearchParams, totalPages]);

  useEffect(() => {
    if (categories.length === 0) return;

    const hasPreviewCategory = categories.some((item) => item.categoryKey === previewCategory);

    if (!hasPreviewCategory) {
      setPreviewCategory(categories[0].categoryKey);
    }
  }, [categories, previewCategory]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = isSomeSelectedOnPage;
    }
  }, [isSomeSelectedOnPage]);

  useEffect(() => {
    if (!showPreviewModal) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closePreviewModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showPreviewModal]);

  const updateParams = (updates: Record<string, string | undefined>, options?: { resetPage?: boolean }) => {
    const next = new URLSearchParams(searchParams);

    Object.entries(updates).forEach(([key, value]) => {
      if (value) {
        next.set(key, value);
      } else {
        next.delete(key);
      }
    });

    if (options?.resetPage !== false) {
      next.delete('page');
    }

    setSearchParams(next);
  };

  const setPageParam = (nextPage: number) => {
    const next = new URLSearchParams(searchParams);
    if (nextPage <= 1) {
      next.delete('page');
    } else {
      next.set('page', String(nextPage));
    }
    setSearchParams(next);
  };

  const handleSearch = (event: React.FormEvent) => {
    event.preventDefault();
    updateParams({ search: searchDraft.trim() || undefined });
  };

  const handleDelete = async (questionId: string) => {
    const question = questions.find(item => item.id === questionId);
    if (!canDelete || !question) return;
    const version = deletionVersion.current;
    if (!(await confirmAction({
      title: 'Delete question?',
      message: question.questionText,
      confirmLabel: 'Delete',
      tone: 'danger',
    })) || version !== deletionVersion.current) return;

    try {
      await deleteQuestion(questionId);
      await queryClient.invalidateQueries({ queryKey: QUESTIONS_QUERY_KEY });
      await refetch();
      toastSuccess('Question deleted.');
    } catch (err) {
      console.error('Failed to delete question:', err);
      toastError(getErrorMessage(err, "Couldn’t delete the question."));
    }
  };

  const handleToggleSelectQuestion = (questionId: string) => {
    const next = new Set(selectedQuestionIds);
    if (!next.delete(questionId)) next.add(questionId);
    setSelectedQuestionIds(next);
  };

  const handleSelectAllOnPage = (checked: boolean) => {
    setSelectedQuestionIds(new Set(checked ? questions.map(question => question.id) : []));
  };

  const [isPublishing,setIsPublishing]=useState(false);
  async function changePublication(isActive:boolean) {
    if (!canUpdate || !selectedCount || isPublishing) return;
    setIsPublishing(true);setListError(null);
    try{await setQuestionPublication(questions.filter(q=>selectedQuestionIds.has(q.id)).map(q=>({id:q.id,revision:q.revision})),isActive);setSelectedQuestionIds(new Set());await queryClient.invalidateQueries({queryKey:QUESTIONS_QUERY_KEY});}
    catch(e){setListError(getErrorMessage(e, 'Publication unconfirmed. Check the selected questions.'));}finally{setIsPublishing(false);}
  }

  const handleClearSelection = () => {
    setSelectedQuestionIds(new Set());
  };

  const handleBulkDelete = async () => {
    if (!canDelete || isBulkDeleting || selectedCount === 0) return;
    const version = deletionVersion.current;

    if (!(await confirmAction({
      title: 'Delete selected questions?',
      message: selectedCount === 1
        ? `Delete the selected question on page ${page}?`
        : `Delete the ${selectedCount} selected questions on page ${page}?`,
      confirmLabel: 'Delete',
      tone: 'danger',
    })) || version !== deletionVersion.current) return;

    setIsBulkDeleting(true);
    setListError(null);
    const idsToDelete = Array.from(selectedQuestionIds);

    try {
      const response = await bulkDeleteQuestionsMutation.mutateAsync({ questionIds: idsToDelete });
      await queryClient.invalidateQueries({ queryKey: QUESTIONS_QUERY_KEY });
      await refetch();
      setSelectedQuestionIds(new Set());
      toastSuccess(`Deleted ${response.deletedCount ?? idsToDelete.length} question${idsToDelete.length === 1 ? '' : 's'}.`);
    } catch (err) {
      console.error('Failed to bulk delete questions:', err);
      setListError(getErrorMessage(err, 'Deletion unconfirmed. Refresh the list before retrying.'));
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const handleToggleActive = async (questionId: string, isActive: boolean) => {
    try {
      await toggleQuestionStatus({ questionId, isActive: !isActive });
      await queryClient.invalidateQueries({ queryKey: QUESTIONS_QUERY_KEY });
      await refetch();
      toastSuccess(!isActive ? 'Question activated.' : 'Question deactivated.');
    } catch (err) {
      console.error('Failed to toggle question:', err);
      toastError(getErrorMessage(err, "Couldn’t change question visibility."));
    }
  };

  const [exportScope,setExportScope] = useState('filtered');

  const handleExport = async () => {
    if (exportScope === 'selected' && !selectedCount) return;
    setIsExporting(true);
    try {
      if (exportScope==='backup') {
        const { makeBackup } = await import('../domains/questions/backupPackage');
        const snapshot = await adminNakama.rpc<{exportId:string;count:number}>('admin_begin_question_export',{packageVersion:3});
        const zip = await makeBackup(snapshot.exportId, snapshot.count, offset =>
          adminNakama.rpc('admin_begin_question_export',{packageVersion:3,exportId:snapshot.exportId,offset}));
        const url = URL.createObjectURL(new Blob([zip.slice().buffer],{type:'application/zip'}));
        const anchor=document.createElement('a');anchor.href=url;anchor.download='question-backup-'+snapshot.exportId+'.zip';
        anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        toastSuccess('Question backup downloaded.');return;
      }
      const exportData = { schemaVersion: 2, exportedAt: new Date().toISOString(), scope: exportScope, total: 0,
        categories: [] as Record<string, unknown>[], errors: [] as string[], questions: [] as Awaited<ReturnType<typeof exportQuestions>>['questions'] };
      const filters={scope:exportScope,category:exportScope==='backup'||category==='all'?undefined:category,
        difficulty:difficulty==='all'?undefined:difficulty,questionType:questionType==='all'?undefined:questionType,search,
        showInactive:exportScope==='selected'||showInactive,ids:exportScope==='selected'?Array.from(selectedQuestionIds):undefined};
      const snapshot=await adminNakama.rpc<{exportId:string}>('admin_begin_question_export',filters);
      let offset = 0; let bytes = 0;
      for (;;) {
        const response = await exportQuestions({exportId:snapshot.exportId,limit:50,offset});
        bytes += new TextEncoder().encode(JSON.stringify(response)).length;
        if(bytes>20*1024*1024)throw new OperatorFeedback('This collection exceeds 20 MB. Export smaller topic collections or selected questions.');
        exportData.questions.push(...response.questions); exportData.errors.push(...response.errors);
        if(offset===0)exportData.categories=response.categories;
        if(!response.hasMore)break;
        offset=response.nextOffset;
      }
      exportData.total=exportData.questions.length;

      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      if(blob.size>20*1024*1024)throw new OperatorFeedback('This file exceeds the import size limit. Export a smaller topic collection.');
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `questions-${category}-${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);

      toastSuccess(`Exported ${exportData.total} question${exportData.total === 1 ? '' : 's'}${exportData.errors.length ? ' · '+exportData.errors.length+' invalid records listed in the file' : ''}.`);
    } catch (err) {
      console.error('Failed to export questions:', err);
      toastError(getErrorMessage(err, "Couldn’t export questions."));
    } finally {
      setIsExporting(false);
    }
  };

  const openPreviewModal = () => {
    setShowPreviewModal(true);
    setPreviewQuestions([]);
    setPreviewError(null);
  };

  const closePreviewModal = () => {
    setShowPreviewModal(false);
    setPreviewQuestions([]);
    setPreviewError(null);
  };

  const loadPreviewQuestions = async () => {
    setIsPreviewLoading(true);
    setPreviewError(null);
    setPreviewQuestions([]);

    try {
      const response = await fetchQuestions({
        category: previewCategory,
        isActive: true,
        limit: PREVIEW_FETCH_LIMIT,
        offset: 0,
      });

      const randomized = shuffleArray(response.items || [])
        .slice(0, PREVIEW_QUESTION_COUNT)
        .map(randomizePreviewQuestion);

      setPreviewQuestions(randomized);
    } catch (err: unknown) {
      console.error('Failed to preview questions:', err);
      const errorMessage = getErrorMessage(err, 'Couldn’t load the question preview.');
      setPreviewError(errorMessage);
    } finally {
      setIsPreviewLoading(false);
    }
  };

  const getDifficultyBadge = (value: string) => {
    const classes = {
      easy: 'badge-easy',
      medium: 'badge-medium',
      hard: 'badge-hard',
    }[value] || 'badge-info';
    return <span className={`badge ${classes}`}>{value}</span>;
  };

  const getQuestionTypeBadge = (value?: string) => {
    const normalized = (value || 'mcq').toLowerCase();
    const label = normalized === 'true_false'
      ? 'True/False'
      : normalized === 'true_false_not_given'
        ? 'TFNG'
        : normalized === 'heading_match'
          ? 'Heading'
          : 'MCQ';

    return <span className="badge badge-info">{label}</span>;
  };

  const showingFrom = total === 0 ? 0 : ((page - 1) * PAGE_SIZE) + 1;
  const showingTo = total === 0 ? 0 : Math.min(page * PAGE_SIZE, total);

  return (
    <div className="page-shell content-library">
      <PageHeader
        title="Questions"
        subtitle="Create and refine the questions behind every game."
        actions={(
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void refetch()} loading={isFetching}>
              Refresh
            </Button>
            {canImport ? (
              <Link to="/questions/import" className="btn btn-secondary">Import questions</Link>
            ) : null}
            <ActionMenu label="Question tools">
              <p className="text-xs font-medium text-slate-500">Preview & export</p>
            <Button onClick={openPreviewModal} variant="secondary">
              Preview
            </Button>
            {canExport ? (<div className="flex gap-2"><Select aria-label="Export scope" value={exportScope} onChange={e=>setExportScope(e.target.value)}><option value="filtered">Filtered results</option><option value="backup">Full question backup</option><option value="selected" disabled={!selectedCount}>Selected questions</option></Select><Button onClick={handleExport} disabled={isExporting || (exportScope === 'selected' && !selectedCount)} variant="secondary">{isExporting?'Preparing…':'Export'}</Button></div>) : null}
              <div className="admin-action-menu__danger">
            {canDelete && <Button variant="danger" onClick={() => setShowTopicDeletion(true)}>Delete all in a topic</Button>}
              </div>
            </ActionMenu>
            {canCreate ? (
              <Link to={"/questions/new?return="+encodeURIComponent("?"+searchParams.toString())} className="btn btn-primary">
                + New question
              </Link>
            ) : null}
          </div>
        )}
      />

      <QuestionWorkspaceNav />
      {canDelete && showTopicDeletion && <DeleteTopicQuestions categories={categories} initialCategory={category}
        onClose={() => setShowTopicDeletion(false)} onDeleted={() => { setSelectedQuestionIds(new Set()); setPageParam(1); }} />}

      {(error || listError) ? (
        <div className="rounded-xl border border-yellow-300/75 bg-yellow-100/70 p-4">
          <p className="text-sm text-yellow-800">
            {listError || getErrorMessage(error, 'Refresh to load the questions.')}
          </p>
        </div>
      ) : null}

      <div className="library-summary" aria-live="polite">
        <span><strong>{total.toLocaleString()}</strong> questions</span>
        <span>{selectedCount} selected</span>
        {activeFilterCount > 0 && <button type="button" onClick={() => setSearchParams({})}>Clear {activeFilterCount} filters</button>}
      </div>

      <div className="library-toolbar">
        <form onSubmit={handleSearch} className="library-filters">
          <div className="library-search">
            <Input
              type="text"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder="Search questions..."
              aria-label="Search questions"
            />
          </div>
          <Select
            aria-label="Topic"
            value={category}
            onChange={(event) => updateParams({ category: event.target.value === 'all' ? undefined : event.target.value })}
            disabled={categoriesLoading}
          >
            <option value="all">All topics</option>
            {categories.map((item) => (
              <option key={item.id} value={item.categoryKey}>{item.name}</option>
            ))}
          </Select>
          <Select
            aria-label="Difficulty"
            value={difficulty}
            onChange={(event) => updateParams({ difficulty: event.target.value === 'all' ? undefined : event.target.value })}
          >
            {DIFFICULTIES.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </Select>
          <Select
            aria-label="Question type"
            value={questionType}
            onChange={(event) => updateParams({ questionType: event.target.value === 'all' ? undefined : event.target.value })}
          >
            <option value="all">Any Type</option>
            {QUESTION_TYPES.map((item) => (
              <option key={item.type} value={item.type}>{item.label}</option>
            ))}
          </Select>
          <Button type="submit">Search</Button>
          <div className="library-sort">
          <Select
            aria-label="Sort questions"
            value={sortBy}
            onChange={(event) => updateParams({ sortBy: event.target.value === 'createdAt' ? undefined : event.target.value })}
          >
            <option value="createdAt">Newest</option>
            <option value="updatedAt">Recently Updated</option>
            <option value="timesShown">Most Shown</option>
            <option value="accuracy">Lowest Accuracy</option>
            <option value="difficulty">Difficulty</option>
            <option value="questionType">Question Type</option>
          </Select>
          <Select
            aria-label="Sort direction"
            value={sortOrder}
            onChange={(event) => updateParams({ sortOrder: event.target.value === 'desc' ? undefined : event.target.value })}
          >
            <option value="desc">Desc</option>
            <option value="asc">Asc</option>
          </Select>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(event) => updateParams({ showInactive: event.target.checked ? '1' : undefined })}
              className="rounded border-slate-300"
            />
            <span className="text-sm text-slate-600">Show inactive</span>
          </label>
          </div>
        </form>
      </div>

      <details className="content-library__saved"><summary>Saved views</summary>
      <SavedViewsToolbar
        storageKey="questions"
        searchParams={searchParams}
        onApply={(next) => setSearchParams(next)}
      />
      </details>

      {(canDelete || canUpdate) && selectedCount > 0 && <div className="admin-bulk-toolbar" role="group" aria-label="Selected question actions">
        <span>{selectedCount} selected</span>

                {canUpdate&&<><Button variant="secondary" disabled={isPublishing} onClick={()=>void changePublication(false)}>Archive selected</Button><Button variant="secondary" disabled={isPublishing} onClick={()=>void changePublication(true)}>Restore selected</Button></>}
                {canDelete&&<Button onClick={handleBulkDelete} disabled={isBulkDeleting} variant="danger">
                  {isBulkDeleting ? 'Deleting...' : `Delete Selected (${selectedCount})`}
                </Button>}
                <Button onClick={handleClearSelection} disabled={isBulkDeleting} variant="secondary">
                  Clear Selection
                </Button>
                    </div>}

      <DataTableShell>
        {isLoading || isPlaceholderData ? (
          <div className="flex items-center justify-center py-16">
            <Spinner size="lg" />
          </div>
        ) : error ? null : questions.length === 0 ? (
          <div className="flex items-center justify-center py-16">
            <EmptyState
              title="No questions found"
              subtitle={activeFilterCount > 0 ? 'Try clearing filters or widening your search.' : 'Create or import questions to build the library.'}
            />
          </div>
        ) : (
          <>
            <table className="content-library__table min-w-full divide-y divide-slate-200">
              <thead className="bg-slate-50">
                <tr>
                  {canDelete || canUpdate ? (
                    <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        checked={isAllSelectedOnPage}
                        onChange={(event) => handleSelectAllOnPage(event.target.checked)}
                        aria-label="Select all questions on this page"
                        className="rounded border-slate-300"
                      />
                    </th>
                  ) : null}
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Question</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Topic</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Difficulty</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Type</th>
                  <th className="px-4 py-3 text-left text-xs font-medium uppercase text-slate-500">Status</th>
                  <th className="px-4 py-3 text-right text-xs font-medium uppercase text-slate-500">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {questions.map((question) => (
                  <tr key={question.id} className="hover:bg-slate-50" data-selected={selectedQuestionIds.has(question.id)}>
                    {canDelete || canUpdate ? (
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={selectedQuestionIds.has(question.id)}
                          onChange={() => handleToggleSelectQuestion(question.id)}
                          aria-label={`Select question ${question.questionText}`}
                          className="rounded border-slate-300"
                        />
                      </td>
                    ) : null}
                    <td className="px-4 py-3">
                      {canUpdate || canCreate ? <Link className="content-library__question line-clamp-2" to={`/questions/${question.id}?return=${encodeURIComponent("?"+searchParams.toString())}`}>{question.questionText}</Link> : <p className="content-library__question line-clamp-2">{question.questionText}</p>}
                      <p className="content-library__stats">{question.timesShown.toLocaleString()} shown · {question.timesShown > 0 ? Math.round((question.timesCorrect / question.timesShown) * 100) : 0}% correct</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-sm capitalize text-slate-600">{question.category.replace(/_/g, ' ')}</span>
                    </td>
                    <td className="px-4 py-3">
                      {getDifficultyBadge(question.difficulty)}
                    </td>
                    <td className="px-4 py-3">
                      {getQuestionTypeBadge(question.questionType)}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`badge ${question.isActive ? 'badge-success' : 'badge-error'}`}>
                        {question.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {canUpdate || canCreate ? (
                          <Link
                            to={`/questions/${question.id}?return=${encodeURIComponent("?"+searchParams.toString())}`}
                            className="text-sm text-primary-600 hover:text-primary-700"
                          >
                            Edit <span aria-hidden="true">→</span>
                          </Link>
                        ) : null}
                        {canUpdate ? (
                          <button
                            type="button"
                            onClick={() => void handleToggleActive(question.id, question.isActive)}
                            className="text-sm text-slate-600 hover:text-slate-700"
                          >
                            {question.isActive ? 'Disable' : 'Enable'}
                          </button>
                        ) : null}
                        {canDelete ? (
                          <button
                            type="button"
                            onClick={() => void handleDelete(question.id)}
                            className="text-sm text-red-600 hover:text-red-700"
                          >
                            Delete
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {total > PAGE_SIZE ? (
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3">
                <p className="text-sm text-slate-600">
                  Showing {showingFrom} to {showingTo} of {total}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setPageParam(Math.max(1, page - 1))}
                    disabled={page === 1}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setPageParam(Math.min(totalPages, page + 1))}
                    disabled={page >= totalPages}
                  >
                    Next
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </DataTableShell>

      <SelectionReadiness category={category === 'all' ? undefined : category} canUpdate={canUpdate} />

      {showPreviewModal ? (
        <Modal
          open={showPreviewModal}
          onClose={closePreviewModal}
          ariaLabel="Preview questions"
          closeOnBackdrop
        >
          <div className="mx-auto max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-800">Preview Questions</h2>
                <p className="text-sm text-slate-600">Randomized options per preview load.</p>
              </div>
              <button
                type="button"
                onClick={closePreviewModal}
                className="px-2 py-1 text-slate-500 hover:text-slate-700"
                aria-label="Close preview"
              >
                X
              </button>
            </div>

            <div className="space-y-4 p-6">
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[200px] flex-1">
                  <label className="mb-1 block text-sm font-medium text-slate-700">Category</label>
                  <Select
                    value={previewCategory}
                    onChange={(event) => setPreviewCategory(event.target.value)}
                  >
                    {categories.map((item) => (
                      <option key={item.id} value={item.categoryKey}>{item.name}</option>
                    ))}
                  </Select>
                </div>
                <Button onClick={() => void loadPreviewQuestions()} disabled={isPreviewLoading}>
                  {isPreviewLoading ? 'Loading...' : 'Load Preview'}
                </Button>
              </div>

              {previewError ? (
                <div className="rounded-lg border border-yellow-200 bg-yellow-50 p-4">
                  <p className="text-sm text-yellow-700">{previewError}</p>
                </div>
              ) : null}

              {isPreviewLoading ? (
                <div className="flex h-40 items-center justify-center">
                  <Spinner />
                </div>
              ) : previewQuestions.length === 0 ? (
                <div className="py-6 text-center text-slate-500">
                  Load a preview to see questions.
                </div>
              ) : (
                <div className="space-y-4">
                  {previewQuestions.map((question, index) => (
                    <div key={question.id || index} className="rounded-lg border border-slate-200 p-4">
                      <div className="mb-2 flex items-center justify-between">
                        {question.image && <QuestionImagePreview image={question.image} />}
                        {question.passageText && <p className="mb-3 whitespace-pre-wrap text-sm text-slate-600">{question.passageText}</p>}
                        <p className="font-medium text-slate-800">{question.questionText}</p>
                        <span className={`badge ${
                          question.difficulty === 'easy'
                            ? 'badge-easy'
                            : question.difficulty === 'medium'
                              ? 'badge-medium'
                              : 'badge-hard'
                        }`}>
                          {question.difficulty}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                        {question.options.map((option, optionIndex) => (
                          <div
                            key={optionIndex}
                            className={`rounded-lg border px-3 py-2 text-sm ${
                              optionIndex === question.correctIndex
                                ? 'border-green-200 bg-green-50 text-green-800'
                                : 'border-slate-200 bg-slate-50 text-slate-700'
                            }`}
                          >
                            {option}
                          </div>
                        ))}
                      </div>
                      {question.explanation ? (
                        <p className="mt-2 text-xs text-slate-500">{question.explanation}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end border-t border-slate-200 px-6 py-4">
              <Button onClick={closePreviewModal} variant="secondary">
                Close
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
