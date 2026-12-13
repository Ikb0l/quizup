import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import { playableForBoard, playPlan, topicChoice, type PlayChoice, type PlayDestination, type PlayRating, type PlayScope, type PlaySelection } from '../lib/playTopics';
import { useDialog } from '../hooks/useDialog';
import { useRankedConduct } from '../hooks/useRankedConduct';
import { useMotionEnabled } from '../hooks/useMotionEnabled';
import { useTopicActivity } from '../hooks/useTopicActivity';
import { usePlayHistory } from '../hooks/usePlayHistory';
import { ArrowLeftIcon, ChevronRightIcon, XIcon } from './ui/Icons';
import { PlaySearch, PlayTopicList } from './PlayTopicList';
import { PlaySubtopicBrowser } from './PlaySubtopics';
import { PlayActions, PlayFacts, PlayRules } from './PlayActions';
import { PlayFriends } from './PlayFriends';
import '../styles/play-picker.css';

type View = 'topics' | 'mix' | 'rules' | 'rankings' | 'challenge' | 'friends';
interface PlayMatchModalProps {
  open: boolean;
  categories: Category[];
  isLoadingCategories?: boolean;
  categoriesError?: string | null;
  requestedTopicId?: string;
  scope?: PlayScope;
  selectedParentCategoryId?: string | null;
  selectedRatingMode?: PlayRating | null;
  selectedSubcategoryIds?: string[];
  selectedAllInCategory?: boolean;
  selectedMode?: PlaySelection['mode'];
  onRetryLoad?: () => void;
  onVisible?: () => void;
  onClose: () => void;
  onConfirm: (selection: PlaySelection) => void;
  onNavigate: (destination: PlayDestination) => void;
}

export function PlayMatchModal(props: PlayMatchModalProps) {
  const history = usePlayHistory(props.open);
  return <AnimatePresence>{props.open && <PlayDialog key="play-picker" {...props} history={history} />}</AnimatePresence>;
}

function PlayDialog(props: PlayMatchModalProps & { history: ReturnType<typeof usePlayHistory> }) {
  const { categories: catalogue, scope, requestedTopicId, selectedParentCategoryId, selectedMode,
    onConfirm, onNavigate, onClose, onVisible, onRetryLoad, history } = props;
  const { t } = useTranslation();
  const titleId = useId();
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const clicked = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const isPresent = useIsPresent();
  const motionEnabled = useMotionEnabled();
  const conduct = useRankedConduct();
  const activity = useTopicActivity(isPresent);
  const categories = useMemo(() => scope ? playableForBoard(catalogue, scope) : catalogue, [catalogue, scope]);
  const initial = (): PlayChoice | null => {
    if (requestedTopicId) return topicChoice(categories, requestedTopicId);
    if (!selectedParentCategoryId) return null;
    return { parentId: selectedParentCategoryId, catalogue: categories,
      subIds: props.selectedAllInCategory === false ? props.selectedSubcategoryIds || [] : [],
      expectedRating: selectedMode === 'practice' ? null : props.selectedRatingMode };
  };
  const [choice, setChoice] = useState(initial);
  const [rating, setRating] = useState<PlayRating | ''>(props.selectedRatingMode || '');
  // Resolve a cold deep link once. Future catalogue changes must validate against that first selection.
  const plan = useMemo(() => choice && playPlan(catalogue, categories, choice, rating), [catalogue, categories, choice, rating]);
  const [familyId, setFamilyId] = useState(choice?.parentId || '');
  if (choice && !choice.catalogue.length && categories.length) {
    const first = initial();
    setChoice(first);
    setFamilyId(first?.parentId || '');
  }
  const family = familyId && categories.some(c => c.parentId === familyId) ? categories.find(c => c.id === familyId) : undefined;
  const [mix, setMix] = useState(() => choice && choice.subIds.length > 1 ? choice.subIds : []);
  const [draft, setDraft] = useState<string[]>([]);
  const [mixSource, setMixSource] = useState<PlayChoice | null>(null);
  const [query, setQuery] = useState('');
  const [familySearch, setFamilySearch] = useState('');
  const [page, setPage] = useState<View>('topics');
  const [friendTopic, setFriendTopic] = useState('');
  const [order, setOrder] = useState<{ recent: string[]; activity: typeof activity.data } | null>(null);
  const origin = useRef({ scroll: 0, topic: '' });
  const previous = useRef({ scroll: 0, focus: null as HTMLElement | null });
  const changed = !!plan?.changed || (page === 'mix' && !!mixSource &&
    playPlan(catalogue, categories, mixSource, '').changed);
  const active = changed ? null : plan;
  const current = active && (choice?.subIds.length === 1 || active.children.length === 1 ? active.topics[0] : active.parent);
  const view = changed ? 'topics' : page;
  const search = family ? familySearch : query;
  const children = useMemo(() => family ? categories.filter(c => c.parentId === family.id) : [], [categories, family]);
  const names = children.filter(c => mix.includes(c.id)).map(c => c.name);
  const validMix = names.length === mix.length;
  const recent = order?.recent ?? history.recent;
  const roots = useMemo(() => categories.filter(c => !c.parentId).length, [categories]);
  const size = view === 'rules' || view === 'friends' || !categories.length ? 'small'
    : family || roots > 4 || recent.length > 1 ? undefined : recent.length ? 'medium' : 'short';
  const mixLabel = !validMix || !names.length ? t('matchUi.allSubtopics') : names.length <= 2
    ? names.join(' + ') : t('matchUi.selectedCount', { count: names.length });
  const blocked = submitting || !isPresent;
  const rememberOrder = () => {
    // Do not move a target under a finger when history or live activity arrives.
    if (!order) setOrder({ recent: history.recent, activity: activity.data });
  };
  const choose = (next: PlayChoice | null) => {
    setChoice(next); setRating(''); setPage('topics');
  };
  function selectTopic(topic: Category, folder: boolean) {
    rememberOrder();
    if (folder) {
      origin.current = { scroll: body.current?.scrollTop || 0, topic: topic.id };
      setFamilyId(topic.id); setFamilySearch(''); setMix([]);
      choose(topicChoice(categories, topic.id));
    } else if (current?.id === topic.id) choose(null);
    else if (topic.id === family?.id) choose({ parentId: topic.id, subIds: validMix ? mix : [], catalogue: categories });
    else choose(topicChoice(categories, topic.id));
  }
  const visit = (next: View) => {
    if (view === 'topics') previous.current = { scroll: body.current?.scrollTop || 0, focus: document.activeElement as HTMLElement };
    if (changed) setChoice(null);
    setPage(next);
  };
  const goBack = () => {
    if (view === 'friends' && active && active.topics.length > 1) setPage('challenge');
    else if (view !== 'topics') setPage('topics');
    else if (family) {
      setFamilyId(''); setFamilySearch(''); setMix([]); choose(null);
    } else onClose();
  };
  const updateSearch = (next: string) => {
    rememberOrder();
    if (family) setFamilySearch(next); else setQuery(next);
    choose(null);
    if (body.current) body.current.scrollTop = 0;
  };
  useDialog({ open: true, onClose: () => {
    if (view === 'topics' && search) updateSearch(''); else goBack();
  }, dialogRef: dialog, initialFocusRef: closeButton });

  useEffect(() => {
    if (!isPresent || !onVisible) return;
    let frame = 0;
    const warm = () => {
      if (backdrop.current && Number(getComputedStyle(backdrop.current).opacity) > 0) onVisible();
      else frame = requestAnimationFrame(warm);
    };
    frame = requestAnimationFrame(warm);
    return () => cancelAnimationFrame(frame);
  }, [isPresent, onVisible]);

  const last = useRef({ view, family: family?.id });
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = { view, family: family?.id };
    if (!body.current || (prev.view === view && prev.family === family?.id)) return;
    let focus: HTMLElement | null = dialog.current?.querySelector('.play-picker__back') || closeButton.current;
    if (view === 'topics' && prev.family && !family) {
      body.current.scrollTop = origin.current.scroll;
      focus = Array.from(body.current.querySelectorAll<HTMLElement>('[data-topic]')).find(el => el.dataset.topic === origin.current.topic) || focus;
    } else if (view === 'topics' && prev.view !== 'topics') {
      const prior = previous.current.focus;
      if (prev.view === 'mix') {
        focus = body.current.querySelector<HTMLElement>('.play-section__tools button') || focus;
      } else {
        body.current.scrollTop = previous.current.scroll;
        if (prior?.isConnected) focus = prior;
        else focus = body.current.querySelector<HTMLElement>('.play-row.is-open .play-picker__topic-choice') || focus;
      }
    } else if (view !== 'topics' || !current) body.current.scrollTop = 0;
    focus?.focus({ preventScroll: true });
  }, [view, family, current]);

  const submit = (mode: PlaySelection['mode']) => {
    const value = active?.selection(mode);
    if (!value || clicked.current || blocked ||
        (mode === 'ranked' && value.ratingMode !== 'learning' && conduct.remainingMs > 0)) return;
    clicked.current = true;
    setSubmitting(true);
    onConfirm(value);
  };
  const openFor = (action: 'rankings' | 'challenge', id: string) => {
    if (blocked || !active?.topics.some(topic => topic.id === id)) return;
    if (action === 'rankings') onNavigate({ type: 'rankings', id });
    else { setFriendTopic(id); visit('friends'); }
  };
  const secondary = (action: 'rankings' | 'challenge') => {
    if (!active) return;
    if (active.topics.length === 1) openFor(action, active.topics[0].id);
    else visit(action);
  };
  const done = () => {
    if (!family || changed) return;
    setMix(draft.length > 1 ? draft : []);
    setFamilySearch('');
    const same = choice && choice.subIds.length === draft.length && choice.subIds.every(id => draft.includes(id));
    if (same) setPage('topics');
    else choose({ parentId: family.id, subIds: draft, catalogue: categories });
  };
  const title = view === 'mix' ? t('playPicker.chooseSubtopics') : view === 'rules' ? t('playPicker.how')
    : view === 'friends' ? t('playPicker.challengeFriend') : view !== 'topics' ? t('playPicker.one')
    : family?.name || t('playPicker.title');
  const retry = onRetryLoad && <button type="button" className="play-link" onClick={onRetryLoad}>{t('common.retry')}</button>;
  const friend = active?.topics.find(item => item.id === friendTopic);
  function renderContent() {
    if (!categories.length) {
      if (props.categoriesError) return null;
      return <div className="play-picker__notice" role="status">
        {props.isLoadingCategories ? t('discovery.loadingTopics') : <><p>{t(scope ? 'competition.noRatedTopics' : 'matchUi.noTopics')}</p>{retry}</>}
      </div>;
    }
    if (view === 'rules') return <PlayRules plan={active} />;
    if (view === 'mix' && family) return <PlaySubtopicBrowser topicName={family.name} topics={children} selected={draft}
      showRating={new Set(children.map(c => c.effectiveRatingPolicy || 'global')).size > 1}
      onAll={() => setDraft([])} onToggle={id => setDraft(ids => ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id])} />;
    if (view === 'friends' && friend) return <PlayFriends topic={friend} onFind={() => onNavigate({ type: 'people' })}
      onSent={id => id ? onNavigate({ type: 'challenge', id }) : onClose()} />;
    if ((view === 'rankings' || view === 'challenge') && active) {
      return <section className="play-section">
        {active.topics.map(topic => <button key={topic.id} type="button" className="play-single-topic"
          onClick={() => openFor(view, topic.id)}>{topic.name}<ChevronRightIcon size={18} /></button>)}
      </section>;
    }
    return <>
      {changed && <p className="play-picker__notice" role="alert">{t('playPicker.selectionChanged')}</p>}
      <PlayTopicList categories={categories} family={family} selected={current || undefined} query={search}
        recent={recent} levels={history.levels} activity={order ? order.activity : activity.data}
        onSelect={selectTopic} mixLabel={mixLabel}
        onMix={() => {
          if (!family) return;
          setMixSource(topicChoice(categories, family.id));
          setDraft(changed ? [] : choice?.subIds || (validMix ? mix : []));
          visit('mix');
        }}
        summary={active && <PlayFacts plan={active} />}
        actions={active && <PlayActions plan={active} conduct={conduct} disabled={blocked} practiceFirst={selectedMode === 'practice'}
          onRating={setRating} onPlay={submit} onMore={secondary} />} />
    </>;
  }
  const transition = { duration: motionEnabled ? .18 : .08, ease: [0.22, 0.61, 0.36, 1] as const };
  return <motion.div ref={backdrop} className="play-picker-backdrop" onClick={isPresent ? onClose : undefined}
    role="presentation" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={transition}>
    <motion.div ref={dialog} className="play-picker"
      data-size={size}
      role="dialog" aria-modal="true" aria-labelledby={titleId}
      tabIndex={-1} data-motion={motionEnabled ? 'on' : 'off'} onClick={event => event.stopPropagation()}
      initial={{ y: motionEnabled ? 18 : 0 }} animate={{ y: 0 }} exit={{ y: motionEnabled ? 12 : 0 }} transition={transition}>
      <header className="play-picker__header">
        {(view !== 'topics' || family) && <button type="button" className="play-picker__back" aria-label={t('common.back')}
          onClick={goBack}><ArrowLeftIcon size={20} /></button>}
        <h1 id={titleId}>{title}</h1>
        {view === 'topics' && <button type="button" aria-label={t('playPicker.how')} onClick={() => visit('rules')}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
            <circle cx="12" cy="12" r="9.3" /><path d="M12 11v5M12 7.5v.2" />
          </svg>
        </button>}
        <button className="play-picker__close" ref={closeButton} type="button" aria-label={t('common.close')} onClick={onClose}><XIcon size={21} /></button>
      </header>
      {view === 'topics' && categories.length > 0 && <PlaySearch label={t(family ? 'playPicker.searchSubtopics' : 'playPicker.searchTopics')}
        value={search} onChange={updateSearch} />}
      <div className="play-picker__body" ref={body} onPointerDownCapture={rememberOrder} onFocusCapture={event => {
        rememberOrder();
        // The dialog trap wraps focus using preventScroll. Reveal the focused
        // control in the sheet without moving the page behind it.
        if (event.target.matches(':focus-visible')) {
          const control = event.target.closest<HTMLElement>('.play-subtopics-browser__option') || event.target;
          const box = control.getBoundingClientRect(), bounds = event.currentTarget.getBoundingClientRect();
          if (box.top < bounds.top) event.currentTarget.scrollTop += box.top - bounds.top;
          else if (box.bottom > bounds.bottom) event.currentTarget.scrollTop += box.bottom - bounds.bottom;
        }
      }}>
        {props.categoriesError && <div className="play-picker__notice" data-feedback="notice" role="alert">
          <p>{t('discovery.loadError')}</p>{retry}</div>}
        {renderContent()}
      </div>
      {view === 'mix' && <footer className="play-picker__footer">
        <button className="play-picker__start" type="button" onClick={done}>{t('playPicker.done')}</button>
      </footer>}
    </motion.div>
  </motion.div>;
}
export default PlayMatchModal;
