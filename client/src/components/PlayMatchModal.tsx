import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import type { Category } from '../shared/types/game';
import { useDialog } from '../hooks/useDialog';
import { useSettingsStore } from '../stores/settingsStore';
import { TopicArtwork } from './discovery/DiscoveryUI';
import { BookIcon, CheckIcon, ChevronRightIcon, PlayIcon, TrophyIcon, XIcon } from './ui/Icons';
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
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);
  const submitRequested = useRef(false);
  const appReducedMotion = useSettingsStore((state) => state.settings.reducedMotion);
  const initialOsReducedMotion = useReducedMotion();
  const [osReducedMotion, setOsReducedMotion] = useState(!!initialOsReducedMotion);
  const reduceMotion = appReducedMotion || !!osReducedMotion;
  const isPresent = useIsPresent();
  useDialog({ open: true, onClose, dialogRef, initialFocusRef: closeRef });
  const parents = categories.filter((category) => !category.parentId);
  const [parentId, setParentId] = useState(selectedParentCategoryId || '');
  const [subIds, setSubIds] = useState(selectedAllInCategory ? [] : selectedSubcategoryIds);
  const [mode, setMode] = useState<MatchMode>(selectedMode);
  const [editing, setEditing] = useState(!selectedParentCategoryId);
  const [submitting, setSubmitting] = useState(false);
  const previousEditing = useRef(editing);
  const parent = parents.find((category) => category.id === parentId) || parents[0];
  const children = categories.filter((category) => category.parentId === parent?.id);
  const validSubIds = subIds.filter((id) => children.some((child) => child.id === id));
  const selection = validSubIds.length
    ? children.filter((child) => validSubIds.includes(child.id))
    : children.length
      ? children
      : parent
        ? [parent]
        : [];
  const topic = validSubIds.length === 1 ? selection[0] : parent;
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
  const blocked = submitting || !!isLoadingCategories || !!categoriesError || !isPresent;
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
    if (previousEditing.current === editing) return;
    previousEditing.current = editing;
    const focusTarget = editing
      ? dialogRef.current?.querySelector<HTMLButtonElement>('.play-picker__topic-choice[aria-pressed="true"]')
      : changeRef.current;
    focusTarget?.focus({ preventScroll: true });
  }, [editing]);

  const submit = () => {
    if (!parent || submitRequested.current || blocked) return;
    submitRequested.current = true;
    setSubmitting(true);
    onConfirm({
      parentCategory: parent.id,
      subcategories: validSubIds,
      allInCategory: validSubIds.length === 0,
      mode,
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
        className="play-picker"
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
          <h1 id={titleId}>
            {t(editing ? 'playPicker.chooseTopic' : 'playPicker.title', {
              defaultValue: editing ? 'Choose a topic' : 'Play',
            })}
          </h1>
          <button
            className="play-picker__close"
            type="button"
            ref={closeRef}
            aria-label={t('common.close')}
            onClick={onClose}
          >
            <XIcon size={21} />
          </button>
        </header>
        <div className="play-picker__body">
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
              key={editing ? 'topics' : 'setup'}
              initial={{ opacity: 0, y: reduceMotion ? 0 : 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={transition}
            >
              {editing ? (
                <div className="play-picker__topics">
                  {parents.map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      className="play-picker__topic-choice"
                      aria-pressed={parent?.id === category.id}
                      onClick={() => {
                        setParentId(category.id);
                        setSubIds([]);
                        setEditing(false);
                      }}
                    >
                      <TopicArtwork topic={category} />
                      <strong>{category.name}</strong>
                      {parent?.id === category.id ? <CheckIcon size={18} /> : <ChevronRightIcon size={18} />}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="play-picker__topic">
                    <TopicArtwork topic={topic || parent} />
                    <strong>{topic?.name}</strong>
                    <button
                      className="play-picker__change"
                      type="button"
                      ref={changeRef}
                      onClick={() => setEditing(true)}
                    >
                      {t('matchUi.change')}
                    </button>
                  </div>
                  {children.length > 0 && (
                    <details className="play-picker__subtopics">
                      <summary>
                        <span>{t('playPicker.subtopics', { defaultValue: 'Subtopics' })}</span>
                        <span className="play-picker__subtopic-count">
                          {validSubIds.length
                            ? t('matchUi.selectedCount', { count: validSubIds.length })
                            : t('matchUi.allSubtopics')}
                        </span>
                        <ChevronRightIcon size={17} />
                      </summary>
                      <div className="play-picker__checks">
                        <label>
                          <input
                            type="checkbox"
                            checked={validSubIds.length === 0}
                            onChange={() => setSubIds([])}
                          />
                          {t('matchUi.allSubtopics')}
                        </label>
                        {children.map((child) => (
                          <label key={child.id}>
                            <input
                              type="checkbox"
                              checked={validSubIds.includes(child.id)}
                              onChange={() =>
                                setSubIds(
                                  validSubIds.includes(child.id)
                                    ? validSubIds.filter((id) => id !== child.id)
                                    : [...validSubIds, child.id]
                                )
                              }
                            />
                            {child.name}
                          </label>
                        ))}
                      </div>
                    </details>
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
                        </span>
                      </button>
                    ))}
                  </div>
                  <p id={modeHintId} className="play-picker__mode-hint" aria-live="polite">
                    {t(mode === 'ranked' ? 'playPicker.rankedHint' : 'playPicker.practiceHint', {
                      defaultValue: mode === 'ranked' ? 'Play for rating' : 'Solo, no rating changes',
                    })}
                  </p>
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
        {!editing && parent && (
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
