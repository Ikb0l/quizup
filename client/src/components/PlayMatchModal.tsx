import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import { useDialog } from '../hooks/useDialog';
import { useRankedConduct, formatConductTime } from '../hooks/useRankedConduct';
import { useSettingsStore } from '../stores/settingsStore';
import { TopicArtwork } from './discovery/DiscoveryUI';
import { BookIcon, PlayIcon, TrophyIcon, XIcon } from './ui/Icons';
import { PlayTopicList } from './PlayTopicList';
import { PlaySubtopicBrowser } from './PlaySubtopics';
import '../styles/play-picker.css';

type MatchMode = 'ranked' | 'practice';
interface PlayMatchModalProps {
  open: boolean;
  categories: Category[];
  isLoadingCategories?: boolean;
  categoriesError?: string | null;
  selectedParentCategoryId?: string | null;
  selectedSubcategoryIds?: string[];
  selectedAllInCategory?: boolean;
  selectedMode?: MatchMode;
  onRetryLoad?: () => void;
  onClose: () => void;
  onConfirm: (selection: {
    parentCategory: string;
    subcategories: string[];
    allInCategory: boolean;
    mode: MatchMode;
    ratingMode?: 'learning' | 'topic' | 'global';
  }) => void;
}

const motionTiming = { duration: 0.22, ease: [0.22, 0.61, 0.36, 1] as const };

export function PlayMatchModal(props: PlayMatchModalProps) {
  return <AnimatePresence>{props.open && <PlayDialog key="play-picker" {...props} />}</AnimatePresence>;
}

function PlayDialog({
  categories,
  selectedParentCategoryId,
  selectedSubcategoryIds = [],
  selectedAllInCategory = true,
  selectedMode = 'ranked',
  isLoadingCategories,
  categoriesError,
  onRetryLoad,
  onClose,
  onConfirm,
}: PlayMatchModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const modeHintId = useId();
  const subtopicSummaryId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const subtopicChangeRef = useRef<HTMLButtonElement>(null);
  const subtopicBackRef = useRef<HTMLButtonElement>(null);
  const submitRequested = useRef(false);
  const appReducedMotion = useSettingsStore((state) => state.settings.reducedMotion);
  const initialOsReducedMotion = useReducedMotion();
  const [osReducedMotion, setOsReducedMotion] = useState(!!initialOsReducedMotion);
  const reduceMotion = appReducedMotion || !!osReducedMotion;
  const isPresent = useIsPresent();
  const parents = categories.filter((category) => !category.parentId);
  const [parentId, setParentId] = useState(selectedParentCategoryId || '');
  const [subIds, setSubIds] = useState(selectedAllInCategory ? [] : selectedSubcategoryIds);
  const [ratingMode, setRatingMode] = useState<'learning' | 'topic' | 'global' | ''>('');
  const [mode, setMode] = useState<MatchMode>(selectedMode);
  const [editing, setEditing] = useState(!selectedParentCategoryId);
  const [editingSubtopics, setEditingSubtopics] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const view = editing ? 'topics' : editingSubtopics ? 'subtopics' : 'setup';
  const conduct = useRankedConduct();
  const previousView = useRef(view);
  useDialog({ open: true, onClose: editingSubtopics ? () => setEditingSubtopics(false) : onClose, dialogRef, initialFocusRef: closeRef });
  const parent = parents.find((category) => category.id === parentId) || parents[0];
  const children = categories.filter((category) => category.parentId === parent?.id);
  const validSubIds = subIds.filter((id) => children.some((child) => child.id === id));
  const chosenTopics = validSubIds.length
    ? children.filter((child) => validSubIds.includes(child.id))
    : children.length
      ? children
      : parent
        ? [parent]
        : [];
  const ratingModes = [...new Set(chosenTopics.map(category => category.effectiveRatingPolicy || 'global'))];
  const effectiveRatingMode = ratingModes.length === 1 ? ratingModes[0] : ratingModes.includes(ratingMode || 'global') && ratingMode ? ratingMode : '';
  const selection = mode === 'practice' || !effectiveRatingMode ? chosenTopics
    : chosenTopics.filter(category => (category.effectiveRatingPolicy || 'global') === effectiveRatingMode);
  const selectedNames = children.filter(child => validSubIds.includes(child.id)).map(child => child.name);
  const subtopicSummary = !validSubIds.length ? t('matchUi.allSubtopics') : selectedNames.length <= 2
    ? selectedNames.join(' + ') : t('matchUi.selectedCount', { count: selectedNames.length });
  const toggleSubtopic = (id: string) => setSubIds(previous => {
    const valid = previous.filter(value => children.some(child => child.id === value));
    return valid.includes(id) ? valid.filter(value => value !== id) : [...valid, id];
  });
  const counts = [
    ...new Set(
      selection
        .map((category) => category.questionsPerMatch)
        .filter((value): value is number => value != null)
    ),
  ];
  const times = [
    ...new Set(
      selection.map((category) => category.timePerQuestion).filter((value): value is number => value != null)
    ),
  ];
  const restricted = mode === 'ranked' && effectiveRatingMode !== 'learning' && conduct.remainingMs > 0;
  const blocked = submitting || !!isLoadingCategories || !!categoriesError || !isPresent || restricted || (mode === 'ranked' && !effectiveRatingMode);
  const transition = reduceMotion ? { duration: 0.1 } : motionTiming;

  // Motion 11 reads this preference on mount; keep an open sheet in sync with OS changes too.
  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setOsReducedMotion(preference.matches);
    update();
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const previous = previousView.current;
    const changedView = previous !== view;
    previousView.current = view;
    if (view === 'topics' && parentId) {
      const selected = bodyRef.current?.querySelector<HTMLButtonElement>(
        '.play-picker__topic-choice[aria-pressed="true"]'
      );
      selected?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (changedView) selected?.focus({ preventScroll: true });
    } else {
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
      if (changedView) {
        const target = view === 'subtopics' ? subtopicBackRef.current
          : previous === 'subtopics' ? subtopicChangeRef.current : changeRef.current;
        target?.focus({ preventScroll: true });
      }
    }
  }, [view, parentId, parent?.id]);

  const submit = () => {
    if (!parent || submitRequested.current || blocked) return;
    submitRequested.current = true;
    setSubmitting(true);
    onConfirm({
      parentCategory: parent.id,
      subcategories: mode === 'ranked' && validSubIds.length ? selection.map(category => category.id) : validSubIds,
      allInCategory: validSubIds.length === 0,
      mode,
      ...(mode === 'ranked' && effectiveRatingMode ? { ratingMode: effectiveRatingMode } : {}),
    });
  };

  return (
    <motion.div
      className="play-picker-backdrop"
      onClick={isPresent ? onClose : undefined}
      role="presentation"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={transition}
    >
      <motion.div
        className={`play-picker${editing ? ' play-picker--topics' : ''}${editingSubtopics ? ' play-picker--subtopics' : ''}`}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        initial={{ y: reduceMotion ? 0 : 16 }}
        animate={{ y: 0 }}
        exit={{ y: reduceMotion ? 0 : 10 }}
        transition={transition}
      >
        <header className="play-picker__header">
          <div><h1 id={titleId}>
            {t(editing ? 'playPicker.chooseTopic' : editingSubtopics ? 'playPicker.chooseSubtopics' : 'playPicker.title', {
              defaultValue: editing ? 'Choose a topic' : 'Play',
            })}
          </h1></div>
          {editingSubtopics ? <button type="button" className="play-picker__back" ref={subtopicBackRef} onClick={() => setEditingSubtopics(false)}>{t('common.back')}</button> : <button
            className="play-picker__close"
            type="button"
            ref={closeRef}
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <XIcon size={21} />
          </button>}
        </header>
        <div
          className="play-picker__body"
          ref={bodyRef}
          onFocusCapture={(event) => {
            if ((editing || editingSubtopics) && event.target instanceof HTMLElement) {
              event.target.closest('.play-picker__topic-choice, .play-subtopics-browser__option')?.scrollIntoView({
                block: 'nearest',
                inline: 'nearest',
              });
            }
          }}
        >
          {categoriesError ? (
            <div className="play-picker__notice" role="alert">
              <p>{t('discovery.loadError')}</p>
              {onRetryLoad && (
                <button className="play-picker__retry" type="button" onClick={onRetryLoad}>
                  {t('common.retry')}
                </button>
              )}
            </div>
          ) : isLoadingCategories && !categories.length ? (
            <p className="play-picker__notice" role="status">
              {t('discovery.loadingTopics')}
            </p>
          ) : !parent ? (
            <p className="play-picker__notice" role="status">
              {t('matchUi.noTopics')}
            </p>
          ) : (
            <motion.div
              key={view}
              initial={{ opacity: 0, y: reduceMotion ? 0 : 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={transition}
            >
              {editing ? (
                <PlayTopicList categories={categories} selected={parentId} onSelect={category => {
                        setParentId(category.id);
                        setSubIds([]);
                        setRatingMode('');
                        setEditing(false);
                      }} />
              ) : editingSubtopics ? (
                <PlaySubtopicBrowser topicName={parent.name} topics={children} selected={validSubIds} onAll={() => setSubIds([])} onToggle={toggleSubtopic} />
              ) : (
                <>
                  <div className="play-picker__topic">
                    <TopicArtwork topic={parent} priority="high" />
                    <div className="play-picker__topic-identity"><strong>{parent.name}</strong>
                      {children.length === 1 && <span>{children[0].name}</span>}
                    </div>
                    <button
                      className="play-picker__change"
                      type="button"
                      ref={changeRef}
                      onClick={() => setEditing(true)}
                    >
                      {t('matchUi.change')}
                    </button>
                  </div>
                  {children.length > 1 && (
                    <button className="play-subtopics-summary" ref={subtopicChangeRef} type="button"
                      aria-label={t('playPicker.changeSubtopics')} aria-describedby={subtopicSummaryId} onClick={() => setEditingSubtopics(true)}>
                      <span className="play-subtopics-summary__text"><span>{t('playPicker.subtopics')}</span><strong id={subtopicSummaryId}>{subtopicSummary}</strong></span>
                      <span className="play-subtopics-summary__action">{t('matchUi.change')}</span>
                    </button>
                  )}
                  <div
                    className="play-picker__modes"
                    role="group"
                    aria-label={t('matchUi.chooseMode')}
                    aria-describedby={modeHintId}
                  >
                    <motion.span
                      className="play-picker__mode-selection"
                      aria-hidden="true"
                      initial={false}
                      style={{ left: reduceMotion && mode === 'practice' ? '50%' : 4 }}
                      animate={{ x: reduceMotion ? 0 : mode === 'practice' ? '100%' : '0%' }}
                      transition={reduceMotion ? { duration: 0 } : transition}
                    />
                    {(['ranked', 'practice'] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        className="play-picker__mode"
                        aria-pressed={mode === value}
                        onClick={() => setMode(value)}
                      >
                        <span className="play-picker__mode-label">
                          {value === 'ranked' ? <TrophyIcon size={19} /> : <BookIcon size={19} />}
                          <strong>
                            {t(value === 'ranked' ? 'search.modeRanked' : 'search.modePractice')}
                          </strong>
                          <small aria-hidden="true">{t(value === 'ranked' ? 'playPicker.rankedShort' : 'playPicker.practiceShort')}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                  <p id={modeHintId} className="play-picker__mode-hint" aria-live="polite">
                    {mode === 'practice' ? t('playPicker.practiceHint') : effectiveRatingMode
                      ? t(`matchmaking.rating.${effectiveRatingMode}`) : t('matchmaking.chooseRating')}
                  </p>
                  {restricted && <div className="play-picker__notice" role="status">
                    <strong>{t('rankedConduct.restricted', {time:formatConductTime(conduct.remainingMs)})}</strong>
                    <p>{t(`rankedConduct.reason.${conduct.status?.reason || 'disconnect'}`)} {t('rankedConduct.practiceAvailable')}</p>
                  </div>}
                  {mode === 'ranked' && ratingModes.length > 1 && (
                    <label className="play-picker__rating-choice">
                      <span>{t('matchmaking.chooseRating')}</span>
                      <select value={effectiveRatingMode} onChange={event => setRatingMode(event.target.value as typeof ratingMode)}>
                        <option value="" disabled>{t('matchmaking.chooseRating')}</option>
                        {ratingModes.map(value => <option key={value} value={value}>{t(`matchmaking.rating.${value}`)}</option>)}
                      </select>
                      {effectiveRatingMode && <small>{t('matchmaking.filteredTopics', { count: selection.length })}</small>}
                    </label>
                  )}
                  {mode === 'ranked' && effectiveRatingMode && effectiveRatingMode !== 'learning' && (
                    <p className="play-picker__mode-hint">{t(selection.every(category => category.overtimeAvailable)
                      ? 'matchmaking.overtimeAvailable' : 'matchmaking.overtimeByTopic')}</p>
                  )}
                  <div className="play-picker__rules">
                    {counts.length === 1 && (
                      <span>
                        <BookIcon size={16} />
                        {t('discovery.questionCount', { count: counts[0] })}
                      </span>
                    )}
                    {times.length === 1 && (
                      <span>
                        <svg
                          width="16"
                          height="16"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <circle cx="12" cy="12" r="9" />
                          <path d="M12 7v5l3 2" />
                        </svg>
                        {t('playPicker.secondsPerQuestion', {
                          count: times[0],
                          defaultValue: '{{count}}s / question',
                        })}
                      </span>
                    )}
                    {(counts.length !== 1 || times.length !== 1) && (
                      <span>{t('playPicker.rulesVary', { defaultValue: 'Rules vary by topic' })}</span>
                    )}
                  </div>
                </>
              )}
            </motion.div>
          )}
        </div>
        {editingSubtopics && (
          <footer className="play-picker__footer">
            <button className="play-picker__start" type="button" onClick={() => setEditingSubtopics(false)}>{t('playPicker.done')}</button>
          </footer>
        )}
        {!editing && !editingSubtopics && parent && (
          <footer className="play-picker__footer">
            <motion.button
              className="play-picker__start"
              type="button"
              disabled={blocked}
              onClick={submit}
              whileTap={reduceMotion ? undefined : { scale: 0.99 }}
              transition={transition}
            >
              <PlayIcon size={20} />
              {submitting
                ? t('overlay.startingMatch')
                : mode === 'practice'
                  ? t('search.startPractice')
                  : t('playPicker.findOpponent', { defaultValue: 'Find opponent' })}
            </motion.button>
          </footer>
        )}
      </motion.div>
    </motion.div>
  );
}
export default PlayMatchModal;
