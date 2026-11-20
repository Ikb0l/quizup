import { getErrorMessage } from '../lib/errors';
import SavedViewsToolbar from '../components/SavedViewsToolbar';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Input, PageHeader, Select, Spinner } from '../components/ui';
import { confirmAction } from '../lib/confirm';
import { useRBAC } from '../hooks/useRBAC';
import { useCategoriesListQuery, useReorderCategoriesMutation, useUpdateCategoryMutation } from '../domains/categories/api';
import { CategoryArtwork } from '../domains/categories/CategoryArtwork';
import { buildTopicIndex, topicMatches } from '../domains/categories/library';
import type { CategoryContract } from '../domains/categories/contracts';

const PAGE_SIZE = 25;
const sortByOrder = (a: CategoryContract, b: CategoryContract) => a.displayOrder - b.displayOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

export default function CategoriesPage() {
  const [params, setParams] = useSearchParams();
  const { can } = useRBAC();
  const canManage = can('categories.manage');
  const query = useCategoriesListQuery({ includeInactive: true });
  const update = useUpdateCategoryMutation();
  const reorder = useReorderCategoriesMutation();
  const [error, setError] = useState('');
  const [showSaved, setShowSaved] = useState(false);
  const topics = useMemo(() => query.data?.categories || [], [query.data]);
  const index = useMemo(() => buildTopicIndex(topics), [topics]);
  const search = params.get('search') || '';
  const status = ['active', 'archived', 'unready', 'all'].includes(params.get('status') || '') ? params.get('status')! : params.get('showInactive') === '1' ? 'all' : 'active';
  const type = params.get('categoryType') || 'all';
  const sort = params.get('sort') || 'order';
  const mode = ['groups', 'grouped'].includes(params.get('view') || '') ? 'groups' : 'all';
  const parent = index.byId.get(params.get('parent') || '');
  const scope = params.get('scope') || 'all';
  const visibility = params.get('visibility') || 'all';
  const busy = update.isPending || reorder.isPending;
  function change(values: Record<string, string | undefined>, replace = false) {
    const next = new URLSearchParams(params); next.delete('page');
    for (const [key, value] of Object.entries(values)) { if (value) next.set(key, value); else next.delete(key); }
    setParams(next, { replace });
  }
  const filtered = useMemo(() => topics.filter(topic => {
    if (status === 'active' && !topic.isActive || status === 'archived' && topic.isActive || status === 'unready' && (!topic.isActive || index.ready(topic))) return false;
    const privateBank = topic.tournamentOnly || topic.effectiveTournamentOnly;
    if (visibility === 'private' && !privateBank || visibility === 'public' && privateBank) return false;
    if (type !== 'all' && topic.categoryType !== type) return false;
    if (scope === 'leaf' && index.children.has(topic.id)) return false;
    if (scope === 'top_level' && topic.parentId || scope === 'children' && !topic.parentId) return false;
    if (search.trim()) return topicMatches(topic, search, index.ancestors(topic));
    if (mode === 'groups') return (topic.parentId && index.byId.has(topic.parentId) ? topic.parentId : '') === (parent?.id || '');
    return true;
  }).sort((a, b) => {
    if (sort === 'name') return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    if (sort === 'questions') return b.questionCount - a.questionCount || sortByOrder(a, b);
    if (sort === 'recent') return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || sortByOrder(a, b);
    return sortByOrder(a, b);
  }), [topics, status, index, type, scope, visibility, search, mode, parent, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const requestedPage = Number(params.get('page'));
  const page = Math.min(pages, Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1);
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const returnTo = '/categories' + (params.size ? '?' + params.toString() : '');
  const editorLink = (id: string) => '/categories/' + id + '?returnTo=' + encodeURIComponent(returnTo) + (parent && id === 'new' ? '&parent=' + parent.id : '');
  async function archive(topic: CategoryContract) {
    if (topic.isActive && !await confirmAction({ title: 'Archive this topic?', message: `“${topic.name}” will leave discovery. Its questions and history stay saved. Active child topics or upcoming tournaments can prevent archiving.`, confirmLabel: 'Archive topic', tone: 'danger' })) return;
    setError('');
    try { await update.mutateAsync({ categoryId: topic.id, updates: { isActive: !topic.isActive, expectedRevision: topic.revision } }); }
    catch (error) { setError(getErrorMessage(error, 'Could not update this topic.')); }
  }
  async function move(topic: CategoryContract, direction: number) {
    const siblings = [...(index.children.get(topic.parentId || '') || [])].sort(sortByOrder);
    const current = siblings.findIndex(item => item.id === topic.id), next = current + direction;
    if (next < 0 || next >= siblings.length) return;
    [siblings[current], siblings[next]] = [siblings[next], siblings[current]];
    setError('');
    try { await reorder.mutateAsync(siblings.map((item, position) => ({ categoryId: item.id, displayOrder: position + 1 }))); }
    catch (error) { setError(getErrorMessage(error, 'Could not reorder topics.')); }
  }
  if (query.isLoading) return <Spinner />;
  if (query.error) return <div data-feedback="notice" role="alert" className="workspace-alert">{getErrorMessage(query.error, "Couldn’t load topics. Refresh to try again.")}<Button onClick={() => void query.refetch()}>Retry</Button></div>;
  return <div className="page-shell topic-library">
    <PageHeader title="Topics" subtitle="Organize knowledge. Build better questions." actions={canManage ? <Link className="btn btn-primary" to={editorLink('new')}>+ Create topic</Link> : undefined} />
    <div className="topic-library__summary"><span><strong>{topics.length}</strong> topics</span><span><strong>{topics.filter(topic => index.children.has(topic.id)).length}</strong> groups</span><span><strong>{topics.filter(topic => !topic.isActive).length}</strong> archived</span></div>
    <div className="topic-library__tools">
      <label className="topic-library__search"><span className="sr-only">Search topics</span><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg><Input type="search" value={search} placeholder="Find a topic, group or keyword…" onChange={event => change({ search: event.target.value || undefined }, true)} /></label>
      <Select aria-label="Topic status" value={status} onChange={event => change({ status: event.target.value, showInactive: undefined })}><option value="active">Active topics</option><option value="all">All statuses</option><option value="unready">Needs attention</option><option value="archived">Archived</option></Select>
      <Select aria-label="Sort topics" value={sort} onChange={event => change({ sort: event.target.value })}><option value="order">Display order</option><option value="name">Name A–Z</option><option value="questions">Most questions</option><option value="recent">Recently updated</option></Select>
    </div>
    <div className="topic-library__navigation">
      <div className="topic-library__views" role="group" aria-label="Browse topics"><button aria-pressed={mode === 'all'} onClick={() => change({ view: 'all', parent: undefined })}>All topics</button><button aria-pressed={mode === 'groups'} onClick={() => change({ view: 'groups' })}>Browse groups</button></div>
      <div className="topic-library__secondary"><button className="topic-library__saved-toggle" aria-expanded={showSaved} onClick={() => setShowSaved(value => !value)}>Saved views</button><details className="topic-library__filters"><summary>Filters{type !== 'all' || scope !== 'all' || visibility !== 'all' ? ' · active' : ''}</summary><div><label>Topic type<Select aria-label="Topic type filter" value={type} onChange={event => change({ categoryType: event.target.value })}><option value="all">All types</option><option value="normal">Normal</option><option value="vocabulary">Vocabulary</option></Select></label><label>Visibility<Select aria-label="Topic visibility" value={visibility} onChange={event => change({ visibility: event.target.value })}><option value="all">Public and tournament banks</option><option value="public">Public topics</option><option value="private">Tournament-only banks</option></Select></label><label>Structure<Select aria-label="Topic structure" value={scope} onChange={event => change({ scope: event.target.value })}><option value="all">Any structure</option><option value="top_level">Top level</option><option value="children">Subtopics</option><option value="leaf">Without subtopics</option></Select></label><button onClick={() => change({ categoryType: undefined, scope: undefined, visibility: undefined, status: undefined, search: undefined, showInactive: undefined })}>Clear filters</button></div></details></div>
    </div>
    {showSaved && <div className="topic-library__saved"><SavedViewsToolbar storageKey="categories" searchParams={params} onApply={next => setParams(next)} /></div>}
    {mode === 'groups' && !search.trim() && <nav className="topic-library__breadcrumbs" aria-label="Topic hierarchy"><button onClick={() => change({ parent: undefined })}>Top level</button>{parent && [...index.ancestors(parent), parent].map(item => <span key={item.id}><span aria-hidden="true">/</span><button aria-current={item.id === parent.id ? 'page' : undefined} onClick={() => change({ parent: item.id })}>{item.name}</button></span>)}</nav>}
    {error && <div data-feedback="notice" role="alert" className="workspace-alert">{error}</div>}
    <div className="topic-library__caption"><span>{search.trim() ? `Results for “${search.trim()}”` : parent && mode === 'groups' ? parent.name : status === 'archived' ? 'Archived topics' : 'Your topic library'}</span><span aria-live="polite">{filtered.length} {filtered.length === 1 ? 'topic' : 'topics'}</span></div>
    {visible.length > 0 && <div className="topic-library__column-head" aria-hidden="true"><span>Topic</span><span>Questions</span><span>Match readiness</span><span>Visibility</span><span /></div>}
    {visible.length ? <ul className="topic-library__rows">{visible.map(topic => {
      const children = index.children.get(topic.id) || [];
      const ancestors = index.ancestors(topic);
      const siblings = [...(index.children.get(topic.parentId || '') || [])].sort(sortByOrder);
      const position = siblings.findIndex(item => item.id === topic.id);
      const isReady = index.ready(topic);
      const missing = Math.max(0, Math.max(topic.minQuestionsRequired, topic.questionsPerMatch) - (topic.eligibleQuestionCount ?? topic.questionCount));
      return <li className="topic-library__row" key={topic.id}>
        <Link className="topic-library__identity" to={editorLink(topic.id)} aria-label={(canManage ? 'Edit ' : 'View ') + topic.name}>
          <CategoryArtwork artworkId={topic.artworkId} iconUrl={topic.iconUrl} icon={topic.icon} name={topic.name} />
          <span><strong>{topic.name}</strong><small>{ancestors.length ? ancestors.map(item => item.name).join(' / ') : 'Top level'}<span className="topic-library__key"> · {topic.categoryKey}</span></small></span>
        </Link>
        <div className="topic-library__content"><span>{topic.questionCount.toLocaleString()} questions{topic.eligibleQuestionCount !== undefined && topic.eligibleQuestionCount !== topic.questionCount && ` · ${topic.eligibleQuestionCount.toLocaleString()} eligible`}</span>{children.length ? <button onClick={() => change({ view: 'groups', parent: topic.id, search: undefined, scope: undefined, categoryType: undefined })}>{children.length} subtopics <span aria-hidden="true">→</span></button> : <small>{topic.categoryType === 'vocabulary' ? 'Vocabulary' : 'Normal topic'}</small>}</div>
        <div className={'topic-library__state ' + (!topic.isActive ? 'is-archived' : isReady ? 'is-ready' : 'is-pending')}><span>{!topic.isActive ? 'Archived' : isReady ? 'Ready to play' : !children.length && missing ? `${missing} questions needed` : 'Needs attention'}</span></div>
        <div className="topic-library__visibility"><span className={topic.tournamentOnly || topic.effectiveTournamentOnly ? 'is-private' : 'is-public'}>{topic.tournamentOnly || topic.effectiveTournamentOnly ? 'Tournament-only' : 'Public'}</span></div>
        <div className="topic-library__actions"><Link className="topic-library__edit" to={editorLink(topic.id)}>{canManage ? 'Edit' : 'View'} <span aria-hidden="true">→</span></Link><details className="topic-library__menu"><summary aria-label={'Actions for ' + topic.name}>•••</summary><div><Link to={'/questions?category=' + encodeURIComponent(topic.categoryKey)}>Manage questions</Link>{canManage && <><button disabled={busy || position === 0} onClick={() => void move(topic, -1)}>Move up</button><button disabled={busy || position === siblings.length - 1} onClick={() => void move(topic, 1)}>Move down</button><button disabled={busy} className={topic.isActive ? 'is-danger' : ''} onClick={() => void archive(topic)}>{topic.isActive ? 'Archive topic' : 'Restore topic'}</button></>}</div></details></div>
      </li>;
    })}</ul> : <div className="category-library-empty"><h2>{topics.length ? 'No matching topics' : 'Start your topic library'}</h2><p>{search || status !== 'active' || scope !== 'all' || type !== 'all' ? 'Try another search or clear your filters.' : 'Create a topic, add an image and fill it with questions.'}</p>{topics.length > 0 && <Button variant="secondary" onClick={() => change({ search: undefined, status: 'all', scope: undefined, visibility: undefined, categoryType: undefined, parent: undefined, view: 'all' })}>Show all topics</Button>}</div>}
    <div className="topic-library__pagination"><span>{filtered.length ? `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, filtered.length)} of ${filtered.length}` : '0 topics'}</span><div><Button variant="secondary" disabled={page <= 1} onClick={() => change({ page: String(page - 1) })}>Previous</Button><span>Page {page} of {pages}</span><Button variant="secondary" disabled={page >= pages} onClick={() => change({ page: String(page + 1) })}>Next</Button></div></div>
  </div>;
}
