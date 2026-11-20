import { buildTopicIndex } from '../domains/categories/library';
import { errorText } from '../../../lib/uiFeedback';
import { getErrorMessage } from '../lib/errors';
import '../domains/questions/content-workspace.css';
import { SeasonDependencyImpact } from '../domains/seasons/DependencyImpact';
import { CategoryImageEditor } from '../domains/categories/CategoryImageEditor';
import { CategoryArtwork } from '../domains/categories/CategoryArtwork';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCategoriesListQuery,
  useCreateCategoryMutation,
  useUpdateCategoryMutation,
} from '../domains/categories/api';
import { useTournamentsQuery } from '../domains/tournaments/api';
import { useRBAC } from '../hooks/useRBAC';
import { Button, Input, PageHeader, Select, Spinner } from '../components/ui';
import type { CategoryContract } from '../domains/categories/contracts';
import type { CategoryInput } from '../types';
import { confirmAction } from '../lib/confirm';
import adminNakama from '../lib/nakama';

export default function CategoryDetailPage() {
  const { id } = useParams();
  const query = useCategoriesListQuery({ includeInactive: true });
  if (query.isLoading) return <Spinner />;
  if (query.error)
    return (
      <p data-feedback="notice" role="alert" className="workspace-alert">
        {getErrorMessage(query.error, "Couldn’t load the topic. Refresh to try again.")}
      </p>
    );
  const category = query.data?.categories.find((c) => c.id === id);
  if (id && id !== 'new' && !category)
    return (
      <p>
        Topic not found. <Link to="/categories">Return to topics</Link>
      </p>
    );
  return (
    <TopicEditor
      key={id || 'new'}
      category={category}
      categories={query.data?.categories || []}
    />
  );
}
function TopicEditor({
  category,
  categories,
}: {
  category?: CategoryContract;
  categories: CategoryContract[];
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const requestedReturn = params.get('returnTo') || '';
  const returnTo = requestedReturn === '/categories' || requestedReturn.startsWith('/categories?') ? requestedReturn : '/categories';
  const queryClient = useQueryClient();
  const { can } = useRBAC();
  const create = useCreateCategoryMutation();
  const update = useUpdateCategoryMutation();
  const initial: CategoryInput = {
    categoryKey: category?.categoryKey || '',
    name: category?.name || '',
    description: category?.description || '',
    icon: category?.icon || '',
    iconUrl: category?.iconUrl || '',
    artworkId: category?.artworkId || null,
    parentId: category?.parentId || (!category && categories.some(c => c.id === params.get('parent') && c.isActive) ? params.get('parent') : null),
    categoryType: category?.categoryType || 'normal',
    ratingPolicy: category?.ratingPolicy || (params.get('parent') ? 'inherit' : 'learning'),
    isActive: category?.isActive ?? true,
    tournamentOnly: category?.tournamentOnly ?? false,
    questionsPerMatch: category?.questionsPerMatch || 7,
    useGlobalQuestionCount: category?.useGlobalQuestionCount ?? true,
    minQuestionsRequired: category?.minQuestionsRequired || 10,
    timePerQuestion: category?.timePerQuestion || 15,
    useGlobalAnswerTime: category?.useGlobalAnswerTime ?? true,
    displayOrder: category?.displayOrder || 0,
    expectedRevision: category?.revision || 1,
  };
  const [form, setForm] = useState(initial);
  const [ratingPolicySubtopics, setRatingPolicySubtopics] = useState<{id:string;revision:number}[] | undefined>();
  const [error, setError] = useState('');
  const [imageBusy, setImageBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const busy = create.isPending || update.isPending || refreshing;
  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || ratingPolicySubtopics !== undefined;
  const tournaments = useTournamentsQuery({
    category: category?.categoryKey,
    limit: 100,
  }, !!category && can('tournaments.view'));
  const impact = useQuery({
    queryKey: ['admin', 'categoryImpact', category?.id],
    queryFn: () =>
      adminNakama.rpc<{
        reservations?: {kind:string; id?:string; label:string; stage:string}[];
        children: number;
        questions: number;
        tournaments: number;
      }>('admin_category_impact', { categoryId: category!.id }),
    enabled: !!category && can('categories.manage'),
  });
  const descendants = new Set<string>();
  if (category) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const item of categories)
        if (
          (item.parentId === category.id ||
            descendants.has(item.parentId || '')) &&
          !descendants.has(item.id)
        ) {
          descendants.add(item.id);
          changed = true;
        }
    }
  }
  const children = category ? categories.filter((c) => c.parentId === category.id) : [];
  const subtopicRevisions = () => categories.filter(c => descendants.has(c.id)).map(c => ({id:c.id,revision:c.revision}));
  const events =
    tournaments.data?.tournaments.filter(
      (t) =>
        t.category === category?.categoryKey &&
        !['completed', 'cancelled'].includes(t.status)
    ) || [];
  const required = Math.max(
    form.minQuestionsRequired || 1,
    form.useGlobalQuestionCount
      ? category?.questionsPerMatch || 7
      : form.questionsPerMatch || 1
  );
  const hierarchy = buildTopicIndex(categories);
  const eligibleChildren = children.filter(child => hierarchy.ready(child));
  const ready =
    form.isActive &&
    (children.length
      ? eligibleChildren.length > 0
      : (category?.eligibleQuestionCount ?? category?.questionCount ?? 0) >= required);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
  const set = <K extends keyof CategoryInput>(
    key: K,
    value: CategoryInput[K]
  ) => setForm((previous) => ({ ...previous, [key]: value }));
  async function submit() {
    if (imageBusy) return;
    setError('');
    if (
      category &&
      (category.parentId !== (form.parentId || undefined) ||
        category.isActive !== form.isActive)
    ) {
      if (
        !(await confirmAction({
          title: 'Apply topic changes?',
          message: `This topic contains ${category.questionCount} published questions, ${impact.data?.children ?? children.length} child topics and is referenced by ${impact.data?.tournaments ?? events.length} upcoming or live tournaments. Content and history will be retained.`,
          confirmLabel: 'Apply changes',
        }))
      )
        return;
    }
    try {
      const payload = { ...form };
      if (payload.useGlobalQuestionCount) delete payload.questionsPerMatch;
      if (payload.useGlobalAnswerTime !== false) delete payload.timePerQuestion;
      if (category)
        await update.mutateAsync({ categoryId: category.id, updates: payload,
          ...(ratingPolicySubtopics !== undefined ? {ratingPolicySubtopics} : {}) });
      else await create.mutateAsync(payload);
      navigate(returnTo);
    } catch (e) {
      setRefreshing(true);
      setError(errorText(e).includes('EDIT_CONFLICT') ? 'EDIT_CONFLICT' : getErrorMessage(e, 'Refresh the topic to check your changes.'));
      try {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['admin', 'categories'] }),
          impact.refetch(),
        ]);
      } finally {
        setRefreshing(false);
      }
    }
  }
  return (
    <div className="page-shell topic-editor">
      <PageHeader
        title={category ? category.name : 'Create a topic'}
        subtitle={
          category
            ? `Topic settings · revision ${category.revision}`
            : 'Organize a subject and prepare it for play.'
        }
        actions={
          <Link className="btn btn-secondary" to={returnTo}>
            All topics
          </Link>
        }
      />
      {category && <div className="topic-editor__readiness" aria-label="Topic summary">
        <div><strong>{category.questionCount.toLocaleString()}</strong><span>Active questions · {category.eligibleQuestionCount ?? category.questionCount} eligible</span></div>
        <div><strong>{ready ? 'Ready for play' : 'Needs attention'}</strong><span>{children.length ? `${eligibleChildren.length} of ${children.length} subtopics ready` : `${required} questions required`}</span></div>
        <div><strong>{category.tournamentOnly || category.effectiveTournamentOnly ? 'Tournament-only' : 'Public topic'}</strong><span>{category.isActive ? 'Active' : 'Archived'}</span></div>
      </div>}
      {error && (
        <div data-feedback="notice" role="alert" className="workspace-alert">
          {error === 'EDIT_CONFLICT' ? 'Another admin edited this record. Review the latest settings.' : error}
          {error === 'EDIT_CONFLICT' && (
            <Button
              type="button"
              variant="secondary"
              disabled={refreshing}
              onClick={() => setReview(true)}
            >
              Review latest settings
            </Button>
          )}
        </div>
      )}
      {review && category && (
        <div className="workspace-alert">
          <p>
            The current server values are shown below. Copy any values you want
            to keep into the form before accepting this revision.
          </p>
          <dl className="grid grid-cols-2 gap-2 my-3">
            {Object.entries(category)
              .filter(([key]) => Object.hasOwn(form, key))
              .map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{String(value ?? 'None')}</dd>
                </div>
              ))}
          </dl>
          <Button
            type="button"
            disabled={refreshing}
            onClick={() => {
              set('expectedRevision', category.revision);
              if (ratingPolicySubtopics !== undefined) setRatingPolicySubtopics(subtopicRevisions());
              setReview(false);
              setError('');
            }}
          >
            Use this revision as the base
          </Button>
        </div>
      )}
      <div className="workspace-split">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy || !can('categories.manage')}>
            <section className="workspace-section">
              <h2>Topic details</h2>{category && <SeasonDependencyImpact kind="topic" id={category.id}/>}
              <div className="grid sm:grid-cols-2 gap-x-5">
                <label className="workspace-field">
                  <span>Topic name</span>
                  <Input
                    required
                    maxLength={100}
                    value={form.name}
                    onChange={(e) => set('name', e.target.value)}
                  />
                </label>
                <label className="workspace-field">
                  <span>Topic key</span>
                  <Input
                    required
                    disabled={!!category}
                    pattern="[a-z0-9_]+"
                    maxLength={50}
                    value={form.categoryKey}
                    onChange={(e) =>
                      set('categoryKey', e.target.value.toLowerCase())
                    }
                  />
                </label>
              </div>
              <label className="workspace-field">
                <span>Description</span>
                <textarea
                  className="input"
                  rows={4}
                  value={form.description}
                  onChange={(e) => set('description', e.target.value)}
                />
              </label>
              <CategoryImageEditor value={{ artworkId: form.artworkId || null, iconUrl: form.iconUrl || '' }} name={form.name} icon={form.icon} disabled={busy || !can('categories.manage')} onBusy={setImageBusy} onChange={image => setForm(previous => ({ ...previous, ...image }))} />
              <label className="workspace-field">
                <span>Fallback symbol</span>
                <Input
                  maxLength={12}
                  value={form.icon}
                  onChange={(e) => set('icon', e.target.value)}
                />
              </label>
            </section>
            <section className="workspace-section">
              <h2>Organization</h2>
              <div className="grid sm:grid-cols-2 gap-x-5">
                <label className="workspace-field">
                  <span>Parent category</span>
                  <Select
                    aria-label="Parent category"
                    value={form.parentId || ''}
                    onChange={(e) => set('parentId', e.target.value || null)}
                  >
                    <option value="">None — top level</option>
                    {categories
                      .filter(
                        (c) =>
                          c.id !== category?.id &&
                          !descendants.has(c.id) &&
                          c.isActive
                      )
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </Select>
                </label>
                <label className="workspace-field">
                  <span>Display order</span>
                  <Input
                    type="number"
                    min={0}
                    value={form.displayOrder}
                    onChange={(e) =>
                      set('displayOrder', Number(e.target.value))
                    }
                  />
                </label>
                <label className="workspace-field">
                  <span>Topic type</span>
                  <Select
                    aria-label="Topic type"
                    value={form.categoryType}
                    onChange={(e) =>
                      set(
                        'categoryType',
                        e.target.value as 'normal' | 'vocabulary'
                      )
                    }
                  >
                    <option value="normal">Normal</option>
                    <option value="vocabulary">Vocabulary</option>
                  </Select>
                </label>
              </div>
            </section>
            <section className="workspace-section">
              <h2>Match settings</h2>
              <label className="flex gap-2 items-center mb-5 text-sm"><input type="checkbox" checked={form.useGlobalAnswerTime!==false} onChange={e=>set('useGlobalAnswerTime',e.target.checked)}/>Use the global answer time{form.useGlobalAnswerTime!==false&&category?` (${category.timePerQuestion}s)`:''}</label>
              <label className="flex gap-2 items-center mb-5 text-sm">
                <input
                  type="checkbox"
                  checked={form.useGlobalQuestionCount !== false}
                  onChange={(e) =>
                    set('useGlobalQuestionCount', e.target.checked)
                  }
                />
                Use the global question count
                {category?.useGlobalQuestionCount
                  ? ` (${category.questionsPerMatch})`
                  : ''}
              </label>
              <div className="grid sm:grid-cols-3 gap-x-5">
                <label className="workspace-field">
                  <span>Questions per match</span>
                  <Input
                    type="number"
                    min={1}
                    max={1000}
                    disabled={form.useGlobalQuestionCount !== false}
                    value={form.questionsPerMatch}
                    onChange={(e) =>
                      set('questionsPerMatch', Number(e.target.value))
                    }
                  />
                </label>
                <label className="workspace-field">
                  <span>Minimum question bank</span>
                  <Input
                    type="number"
                    min={1}
                    max={10000}
                    required
                    value={form.minQuestionsRequired}
                    onChange={(e) =>
                      set('minQuestionsRequired', Number(e.target.value))
                    }
                  />
                </label>
                <label className="workspace-field">
                  <span>Answer time (seconds)</span>
                  <Input
                    type="number"
                    min={5}
                    max={200}
                    required
                    disabled={form.useGlobalAnswerTime!==false}
                    value={form.timePerQuestion}
                    onChange={(e) =>
                      set('timePerQuestion', Number(e.target.value))
                    }
                  />
                </label>
              </div>
              <label className="workspace-field">
                <span>Competitive rating</span>
                <Select value={form.ratingPolicy} onChange={(e) => set('ratingPolicy', e.target.value as CategoryInput['ratingPolicy'])}>
                  <option value="learning">Learning · no competitive rating</option>
                  <option value="topic">Topic ranked · topic rating only</option>
                  <option value="global">Global ranked · global and topic ratings</option>
                  <option value="inherit">Inherit from parent · learning at root</option>
                </Select>
                {category?.effectiveRatingPolicy && <small>Effective policy: {category.effectiveRatingPolicy} · source: {category.ratingPolicySource}</small>}
                <small>Approve global play after reviewing the question bank, scoring and pacing. Changes apply to new games; existing games keep their rules.</small>
              </label>
              {category && (descendants.size > 0 || ratingPolicySubtopics !== undefined) && <label className="flex items-start gap-3 mb-5 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={ratingPolicySubtopics !== undefined}
                  onChange={e => setRatingPolicySubtopics(e.target.checked ? subtopicRevisions() : undefined)} />
                <span><strong>Apply this rating policy to all subtopics</strong>
                  <small className="block text-slate-500">{ratingPolicySubtopics?.length ?? descendants.size} subtopics, including nested and archived topics, will inherit from this parent. Replaces their individual rating settings; future changes to this parent will apply too.</small>
                </span>
              </label>}
              {impact.data?.reservations?.map((item,index) => <p className="mb-2 text-sm" key={item.id || index}>
                Bank reserved by {item.id ? <Link to={item.kind === 'tournament' ? '/tournaments/'+item.id : '/seasons?season='+item.id}>{item.label}</Link> : item.label} ({item.stage}).
              </p>)}
              {categories.some(c => c.id === form.parentId && (c.effectiveTournamentOnly || c.tournamentOnly)) &&
                <p className="mb-2 text-sm">This topic inherits tournament-only visibility from its parent.</p>}
              <label className="flex items-start gap-3"><input type="checkbox" disabled={!!impact.data?.reservations?.length} checked={form.tournamentOnly === true} onChange={e => set('tournamentOnly', e.target.checked)}/><span><strong>Tournament-only question bank</strong><small className="block text-slate-500">Hidden from public topics, practice, ranked games and challenges. Applies to all child topics. Use fresh questions; prior public exposure cannot be undone.</small></span></label>
              <label className="flex gap-2 items-center text-sm">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => set('isActive', e.target.checked)}
                />
                Active topic
              </label>
            </section>
            <div className="workspace-actions">
              <Button type="submit" disabled={imageBusy}>
                {busy ? 'Saving…' : category ? 'Save topic' : 'Create topic'}
              </Button>
              {category && (
                <Link
                  to={'/questions?category=' + category.categoryKey}
                  className="btn btn-secondary"
                >
                  Manage questions
                </Link>
              )}
            </div>
          </fieldset>
        </form>
        <aside className="workspace-sticky topic-editor__preview">
          <p className="topic-editor__preview-label">Topic preview</p>
          <CategoryArtwork artworkId={form.artworkId} iconUrl={form.iconUrl} name={form.name} icon={form.icon} className="category-artwork--editor-cover" />
          <h2 className="mt-5 font-bold text-xl">
            {form.name || 'Your topic'}
          </h2>
          <p className="text-sm text-slate-500 mt-2 whitespace-pre-wrap">
            {form.description}
          </p>
          <div className="workspace-section">
            <strong className={ready ? 'text-emerald-700' : 'text-amber-800'}>
              {ready ? 'Ready for play' : 'Not ready for play'}
            </strong>
            <p className="mt-2 text-sm text-slate-600">
              {children.length
                ? `${eligibleChildren.length} of ${children.length} child topics have enough content.`
                : `${category?.questionCount || 0} published questions · ${required} required.`}
            </p>
          </div>
          {!!children.length && (
            <section className="workspace-section">
              <h2>Child topics</h2>
              {children.slice(0, 8).map((c) => (
                <Link
                  key={c.id}
                  className="block py-2 text-sm text-primary-700"
                  to={'/categories/' + c.id}
                >
                  {c.name} · {c.questionCount} questions
                </Link>
              ))}
              {children.length > 8 && <Link className="block py-3 text-sm font-semibold text-primary-700" to={'/categories?view=groups&parent=' + category!.id}>Browse all {children.length} subtopics →</Link>}
            </section>
          )}
          {!!events.length && (
            <section className="workspace-section">
              <h2>Upcoming and live events</h2>
              {events.map((event) => (
                <Link
                  key={event.id}
                  className="block py-2 text-sm text-primary-700"
                  to={'/tournaments/' + event.id}
                >
                  {event.name} · {event.status}
                </Link>
              ))}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
