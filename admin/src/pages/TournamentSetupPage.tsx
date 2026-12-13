import { errorText } from '../../../lib/uiFeedback';
import { getErrorMessage } from '../lib/errors';
import OperationsPolicyFields from '../components/tournaments/OperationsPolicyFields';
import { operationsPreset, roundLabel } from '../../../lib/tournamentOperations';
import type { CalendarPreview } from '../../../lib/tournamentOperations';
import { useAdminAuthStore } from '../stores/authStore';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCategories } from '../hooks/useCategories';
import { useRBAC } from '../hooks/useRBAC';
import { Button, Input, PageHeader, Select } from '../components/ui';
import QuestionPoolPicker from '../components/tournaments/QuestionPoolPicker';
import { buildBestOfConfig, BEST_OF_OPTIONS } from '../lib/tournamentBestOf';
import {
  createTournament,
  updateTournament,
  fetchTournamentDetail,
} from '../domains/tournaments/api';
import type { TournamentDetail } from '../domains/tournaments/contracts';
import adminNakama from '../lib/nakama';
import './TournamentSetupPage.css';

type Preflight = {
  ready: boolean;
  available: number;
  required: number;
  recommended?: number;
  budgetAvailable?: number;
  counts?: {authored:number; inactive:number; invalid:number; unique:number; previouslyPublic:number};
  errors: string[];
  topics: { category: string; count: number; ready: boolean }[];
};
function BankCounts({data}: {data: Preflight}) {
  const counts = data.counts;
  const reasons = counts ? [
    [counts.inactive, 'inactive'],
    [counts.invalid, 'invalid'],
    [Math.max(0, counts.authored - counts.inactive - counts.invalid - counts.unique), 'duplicate'],
    [counts.previouslyPublic, 'previously public'],
    [Math.max(0, counts.unique - data.available - counts.previouslyPublic), 'reserved or conflicting'],
  ].filter(([count]) => Number(count) > 0).map(([count, label]) => count + ' ' + label) : [];
  return <div className="space-y-1 text-sm text-slate-600">
    {counts && <p>{counts.authored.toLocaleString()} authored · {data.available.toLocaleString()} eligible{reasons.length ? ' · ' + reasons.join(' · ') : ''}</p>}
    {data.recommended !== undefined && <p>{data.required} required per game. Series and replays have {data.budgetAvailable?.toLocaleString()} unique questions available against a recommended {data.recommended.toLocaleString()}.</p>}
  </div>;
}

function localDate(value?: string) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
const rankedQualificationSource = 'legacy-v1';

function tournamentForm(tournament?: TournamentDetail['tournament']) {
  return {
    operationsPolicy: tournament ? tournament.operationsPolicy || null : operationsPreset('live', Intl.DateTimeFormat().resolvedOptions().timeZone),
    name: tournament?.name || '',
    description: tournament?.description || '',
    format: tournament?.format || 'single_elimination',
    bracketSize: tournament?.bracketSize || 16,
    seedingMode: tournament?.seedingMode || 'mmr',
    grandFinalReset: tournament?.grandFinalReset || false,
    bestOfByRound: buildBestOfConfig(
      tournament?.bracketSize || 16,
      tournament?.format || 'single_elimination',
      tournament?.seedingMode || 'mmr',
      tournament?.bestOfByRound
    ),
    category: tournament?.category || '',
    bankPolicy: tournament?.bankPolicy || 'private' as const,
    ratingSource:tournament?.ratingSource || 'global',
    ratingTopic:tournament?.ratingTopic || '',
    eligibilityMode:tournament?.eligibilityMode || (tournament?'mmr_range':'open'),
    qualificationRules:{seasonId:rankedQualificationSource,topN:100,reserveCount:20,minGames:20,minOpponents:5,activityDays:14,minParticipants:2,
      cutoffAt:'',checkInDeadline:'',acceptBy:'',reservedSlots:8,...tournament?.qualificationRules},
    matchRatingMode:tournament?.matchRatingMode || 'topic_policy',
    overtimeEnabled:tournament?.overtimeEnabled ?? !tournament,
    questionCount: tournament?.questionCount || 7,
    timePerQuestionSeconds: (tournament?.timePerQuestionMs || 15000) / 1000,
    registrationStart: localDate(tournament?.registrationStart),
    registrationEnd: localDate(tournament?.registrationEnd),
    tournamentStart: localDate(tournament?.tournamentStart),
    minMmr: tournament?.minMmr ?? 0,
    maxMmr: tournament?.maxMmr ?? 10000,
    allowSpectators: tournament?.allowSpectators ?? true,
    progressionEligible: tournament?.progressionEligible || false,
    questionPoolIds: tournament?.questionPoolIds || [],
    botPolicy: tournament?.botPolicyOverride || {},
    rewards: tournament?.rewards || {
      '1st': { competition_points: 100 },
      '2nd': { competition_points: 50 },
      '3rd': { competition_points: 25 },
      top8: { competition_points: 10 },
      participant: {},
    },
  };
}
export default function TournamentSetupPage() {
  return <TournamentSetup />;
}
export function TournamentSetup({
  tournament,
  onSaved,
  onClose,
}: {
  tournament?: TournamentDetail['tournament'];
  onSaved?: () => void;
  onClose?: () => void;
}) {
  const embedded = Boolean(onClose);
  const prizeField = tournament && tournament.placementRewardPolicy !== 'progression' ? 'mmr_bonus' : 'competition_points';
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { can } = useRBAC();
  const admin = useAdminAuthStore((state) => state.admin);
  const { categories } = useCategories();
  const [currentStatus, setCurrentStatus] = useState(tournament?.status);
  const paused = currentStatus === 'paused';
  const initial = tournamentForm(tournament);
  const template = !tournament ? location.state?.tournamentTemplate as (Partial<typeof initial> & { timePerQuestionMs?: number }) | undefined : undefined;
  if (template) {
    for (const key of Object.keys(initial) as Array<keyof typeof initial>) {
      if (key in template) Object.assign(initial, { [key]: template[key] });
    }
    if (template.timePerQuestionMs) initial.timePerQuestionSeconds = template.timePerQuestionMs / 1000;
    initial.rewards = Object.fromEntries(Object.entries(initial.rewards).map(([key, reward]) => {
      const { mmr_bonus, ...copied } = reward;
      return [key, { ...copied, ...(mmr_bonus ? { competition_points: (copied.competition_points || 0) + mmr_bonus } : {}) }];
    }));
    initial.registrationStart = ''; initial.registrationEnd = ''; initial.tournamentStart = '';
    initial.qualificationRules = tournamentForm().qualificationRules;
    if (initial.eligibilityMode === 'top_n') initial.eligibilityMode = 'open';
  }
  const backupKey = `admin-tournament-draft:${admin?.telegramId}:${tournament?.id || 'new'}`;
  const [recovered] = useState(() => {
    if (template) return null;
    try {
      return JSON.parse(sessionStorage.getItem(backupKey) || 'null') as {
        revision: number;
        form: typeof initial;
      } | null;
    } catch {
      return null;
    }
  });
  const [form, setForm] = useState(() => {
    const draft = recovered ? { ...initial, ...recovered.form } : initial;
    // A previous editor could save a draft with a different, read-only capacity.
    if (tournament) draft.bracketSize = tournament.bracketSize;
    if (draft.eligibilityMode === 'top_n') draft.seedingMode = 'mmr';
    return draft;
  });
  const [baseline, setBaseline] = useState(initial);
  const [publishedQualificationRules, setPublishedQualificationRules] = useState(tournament?.qualificationRules || {});
  const [baseRevision, setBaseRevision] = useState(
    recovered?.revision ?? tournament?.revision ?? 0
  );
  const [latest, setLatest] = useState<TournamentDetail['tournament'] | null>(
    null
  );
  const [choices, setChoices] = useState<Record<string, 'mine' | 'latest'>>({});
  const remote = latest ? tournamentForm(latest) : null;
  const differences = remote
    ? (Object.keys(form) as Array<keyof typeof form>).filter(
        (key) => JSON.stringify(form[key]) !== JSON.stringify(remote[key])
      )
    : [];
  async function compare() {
    if (!tournament) return;
    setBusy(true);
    try {
      const response = await fetchTournamentDetail(tournament.id);
      setLatest(response.tournament);
      setChoices({});
      setError('');
    } catch (e) {
      setError(errorText(e).includes('EDIT_CONFLICT') ? 'EDIT_CONFLICT' : getErrorMessage(e, 'Couldn’t load the latest tournament. Try comparing again.'));
    } finally {
      setBusy(false);
    }
  }
  function applyComparison() {
    if (!latest || !remote) return;
    const merged = { ...form };
    for (const key of differences)
      if (choices[key] === 'latest')
        Object.assign(merged, { [key]: remote[key] });
    if (merged.eligibilityMode === 'top_n') merged.seedingMode = 'mmr';
    setForm(merged);
    setBaseline(remote);
    setPublishedQualificationRules(latest.qualificationRules || {});
    setCustomPool(merged.questionPoolIds.length > 0);
    setBaseRevision(latest.revision);
    setCurrentStatus(latest.status);
    setLatest(null);
    setStep(0);
    setError('');
  }
  const [step, setStep] = useState(0);
  const [customPool, setCustomPool] = useState(form.questionPoolIds.length > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    baseRevision !== (tournament?.revision || 0)
      ? 'EDIT_CONFLICT'
      : ''
  );
  const submitting = useRef(false);
  const stepsRef=useRef<HTMLOListElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(()=>{stepsRef.current?.querySelector('[aria-current="step"]')?.scrollIntoView?.({block:'nearest',inline:'center',behavior:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});},[step]);
  useLayoutEffect(() => { if (embedded && scrollRef.current) scrollRef.current.scrollTop = 0; }, [step, embedded]);
  const dirty = JSON.stringify(form) !== JSON.stringify(baseline);
  const steps = paused
    ? ['Details', 'Review']
    : [
        'Details',
        'Schedule',
        'Format',
        'Questions',
        'Bots & rewards',
        'Review',
      ];
  const last = step === steps.length - 1;
  const bestOf = buildBestOfConfig(
    form.bracketSize,
    form.format,
    form.seedingMode,
    form.bestOfByRound
  );
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((previous) => ({ ...previous, [key]: value }));
  useEffect(() => {
    if (dirty)
      try {
        sessionStorage.setItem(
          backupKey,
          JSON.stringify({ revision: baseRevision, form })
        );
      } catch {
        /* Private mode/quota must not block editing. */
      }
    else
      try {
        sessionStorage.removeItem(backupKey);
      } catch {
        /* Optional recovery storage. */
      }
    const guard = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, backupKey, form, baseRevision]);
  const content = {
    bankPolicy: form.bankPolicy, showCounts: true,
    bracketSize: form.bracketSize, format: form.format, bestOfByRound: bestOf, grandFinalReset: form.grandFinalReset,
    replayBudget: form.operationsPolicy?.replayBudget ?? 2,
    category: form.category || null,
    questionCount: form.questionCount,
    overtimeEnabled:form.overtimeEnabled,
    questionPoolIds: customPool ? form.questionPoolIds : [],
  };
  const readiness = useQuery({
    queryKey: ['admin', 'tournamentPreflight', content],
    queryFn: () =>
      adminNakama.rpc<Preflight>('admin_tournament_preflight', content),
    enabled: !paused && (step === 3 || last),
    staleTime: 0,
    retry: false,
  });
  const scheduleValid =
    !!form.registrationStart &&
    !!form.registrationEnd &&
    !!form.tournamentStart &&
    new Date(form.registrationStart) < new Date(form.registrationEnd) &&
    new Date(form.registrationEnd) <= new Date(form.tournamentStart);
  const calendarSettings = {
    format: form.format, bracketSize: form.bracketSize, bestOfByRound: bestOf,
    questionCount: form.questionCount, timePerQuestionMs: form.timePerQuestionSeconds * 1000,
    overtimeEnabled: form.overtimeEnabled, grandFinalReset: form.grandFinalReset,
    tournamentStart: form.tournamentStart && Number.isFinite(Date.parse(form.tournamentStart)) ? new Date(form.tournamentStart).toISOString() : null,
  };
  const calendarPreview = useQuery({
    queryKey: ['admin', 'tournamentCalendarDraft', calendarSettings, form.operationsPolicy],
    queryFn: () => adminNakama.rpc<CalendarPreview>('admin_preview_tournament_operations', { kind: 'calendar', settings: calendarSettings, policy: form.operationsPolicy }),
    enabled: !paused && !!form.operationsPolicy && scheduleValid && (step === 1 || last), retry: false,
  });
  const qualificationScheduleValid = form.eligibilityMode !== 'top_n' || (
    Number.isFinite(Date.parse(form.qualificationRules.cutoffAt)) &&
    Number.isFinite(Date.parse(form.qualificationRules.checkInDeadline)) &&
    Date.parse(form.qualificationRules.cutoffAt) < Date.parse(form.qualificationRules.checkInDeadline) &&
    Date.parse(form.registrationStart) < Date.parse(form.qualificationRules.checkInDeadline) &&
    Date.parse(form.qualificationRules.checkInDeadline) <= Date.parse(form.registrationEnd) &&
    Date.parse(form.qualificationRules.checkInDeadline) <= Date.parse(form.tournamentStart)
  );
  const topNMode = form.eligibilityMode === 'top_n';
  const unsupportedSource = topNMode && form.qualificationRules.seasonId !== rankedQualificationSource;
  function fitQualificationToBracket(bracketSize: number) {
    const topN = Math.min(form.qualificationRules.topN, bracketSize);
    const minParticipants = Math.min(form.qualificationRules.minParticipants, topN);
    set('qualificationRules', { ...form.qualificationRules, topN, minParticipants });
  }

  const issues = [
    !paused && unsupportedSource ? 'Choose current ranked records on the Format step to replace the unsupported qualification source.' : '',
    !paused && topNMode && !(form.qualificationRules.topN >= 2 && form.qualificationRules.topN <= form.bracketSize &&
      form.qualificationRules.minParticipants >= 2 && form.qualificationRules.minParticipants <= form.qualificationRules.topN)
      ? 'Qualified players must fit the bracket and meet the minimum to start.' : '',
    !paused && !qualificationScheduleValid
      ? 'Check-in must close after registration opens and the snapshot, and no later than registration closes or the tournament starts.' : '',

    !form.name.trim() ? 'Enter a tournament name.' : '',
    !paused && !scheduleValid
      ? 'Registration must open before it closes, and close by the tournament start.'
      : '',
    form.minMmr > form.maxMmr
      ? 'Minimum rating cannot exceed maximum rating.'
      : '',
    form.bankPolicy === 'ordinary' && !form.category ? 'Choose a public topic for this casual tournament.' : '',
    customPool && !form.questionPoolIds.length
      ? 'Select questions or switch to the topic bank.'
      : '',
  ].filter(Boolean);
  async function submit() {
    if (submitting.current) return;
    if (latest) {
      setError('Finish comparing the changes before saving.');
      return;
    }
    if (issues.length) {
      setError(issues.join(' '));
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      if (!paused && form.operationsPolicy) await adminNakama.rpc('admin_preview_tournament_operations', { kind: 'calendar', settings: calendarSettings, policy: form.operationsPolicy });
      if (!paused) {
        const checked = await adminNakama.rpc<Preflight>(
          'admin_tournament_preflight',
          content
        );
        if (!checked.ready) throw Error(checked.errors.join(' '));
      }
      const payload = paused
        ? {
            name: form.name.trim(),
            description: form.description,
            allowSpectators: form.allowSpectators,
          }
        : {
            ...form,
            ...content,
            operationsPolicy: form.operationsPolicy || undefined,
            botPolicy: form.operationsPolicy?.mode === 'multi_day' || ['top_n','selected','mixed'].includes(form.eligibilityMode) ? { ...form.botPolicy, enabled: false, fillOnStart: false, replaceMissingBeforeMatch: false } : form.botPolicy,
            // Hidden defaults are for the top-N editor, not a change to published rules.
            qualificationRules: form.bankPolicy==='ordinary' ? {} : ['top_n','selected','mixed'].includes(form.eligibilityMode)
              ? form.qualificationRules : publishedQualificationRules,
            name: form.name.trim(),
            bestOfByRound: bestOf,
            timePerQuestionMs: form.timePerQuestionSeconds * 1000,
            registrationStart: new Date(form.registrationStart).toISOString(),
            registrationEnd: new Date(form.registrationEnd).toISOString(),
            tournamentStart: new Date(form.tournamentStart).toISOString(),
          };
      const result = tournament
        ? await updateTournament({
            ...payload,
            tournamentId: tournament.id,
            expectedRevision: baseRevision,
          })
        : await createTournament(payload);
      try {
        sessionStorage.removeItem(backupKey);
      } catch {
        /* Optional recovery storage. */
      }
      await queryClient.invalidateQueries({
        queryKey: ['admin', 'tournaments'],
      });
      if (onSaved) onSaved();
      else navigate('/tournaments/' + result.tournamentId);
    } catch (e) {
      setError(errorText(e).includes('EDIT_CONFLICT') ? 'EDIT_CONFLICT' : getErrorMessage(e, 'Save unconfirmed. Check the tournament before retrying.'));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  const check = (
    name: string,
    checked: boolean,
    change: (value: boolean) => void,
    disabled = false
  ) => (
    <label className="tournament-setup__check flex items-center gap-3 py-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => change(e.target.checked)}
      />
      {name}
    </label>
  );
  const numeric = (
    key: 'questionCount' | 'timePerQuestionSeconds' | 'minMmr' | 'maxMmr',
    label: string,
    min: number,
    max: number
  ) => (
    <label className="workspace-field">
      <span>{label}</span>
      <Input
        type="number"
        required
        min={min}
        max={max}
        value={form[key]}
        onChange={(e) => set(key, Number(e.target.value))}
      />
    </label>
  );
  return (
    <div className={'page-shell tournament-setup' + (embedded ? ' tournament-setup--dialog' : '')}>
      <div className="tournament-setup__header">
      <PageHeader
        className="tournament-setup__titlebar"
        title={tournament ? 'Edit tournament' : 'Create tournament'}
        subtitle={
          paused
            ? 'This event is paused. Match rules and content are fixed.'
            : 'Prepare the event, check its content, then open it to players.'
        }
        actions={
          onClose ? (
            <Button type="button" variant="secondary" className="tournament-setup__close-button" aria-label="Close editor" onClick={onClose}>
              <span className="tournament-setup__close-label">Close editor</span>
              <span className="tournament-setup__close-icon" aria-hidden="true">×</span>
            </Button>
          ) : (
            <Link className="btn btn-secondary" to="/tournaments">
              All tournaments
            </Link>
          )
        }
      />
      <ol ref={stepsRef} className="workspace-steps">
        {steps.map((label, i) => (
          <li key={label} aria-current={i === step ? 'step' : undefined}>
            <button type="button" aria-label={`${i + 1}. ${label}`} onClick={() => setStep(i)}>
              <span className="tournament-step-number" aria-hidden="true">{i + 1}</span><span>{label}</span>
            </button>
          </li>
        ))}
      </ol>
      </div>
      <div ref={scrollRef} className="tournament-setup__scroll">
      {template && <p className="text-sm text-slate-600">Copied settings into a new draft. Set new dates and review eligibility. Legacy rating prizes become competition points.</p>}
      {error && (
        <p data-feedback="notice" role="alert" className="workspace-alert">
          {error === 'EDIT_CONFLICT' ? 'The tournament changed. Compare the latest event before saving.' : error}
          {error === 'EDIT_CONFLICT' &&
            ' Your draft is retained. Reload the latest event before applying it.'}
        </p>
      )}
      {tournament && error === 'EDIT_CONFLICT' && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => void compare()}
        >
          Compare latest event
        </Button>
      )}
      {latest && remote && (
        <section className="workspace-section">
          <h2>Compare with revision {latest.revision}</h2>
          <p className="text-sm text-slate-600 mb-4">
            Choose which settings to retain before saving.
          </p>
          {differences.map((key) => (
            <div
              className="grid sm:grid-cols-3 gap-4 py-3 border-b text-sm"
              key={key}
            >
              <strong>{key}</strong>
              <label className="min-w-0 break-words">
                <input
                  type="radio"
                  name={'merge-' + key}
                  checked={choices[key] === 'mine'}
                  onChange={() => setChoices({ ...choices, [key]: 'mine' })}
                />{' '}
                Keep draft
                <pre className="whitespace-pre-wrap break-all">
                  {JSON.stringify(form[key], null, 2)}
                </pre>
              </label>
              <label className="min-w-0 break-words">
                <input
                  type="radio"
                  name={'merge-' + key}
                  checked={choices[key] === 'latest'}
                  onChange={() => setChoices({ ...choices, [key]: 'latest' })}
                />{' '}
                Use latest
                <pre className="whitespace-pre-wrap break-all">
                  {JSON.stringify(remote[key], null, 2)}
                </pre>
              </label>
            </div>
          ))}
          {['upcoming', 'registration', 'paused'].includes(latest.status) ? (
            <Button
              className="mt-4"
              type="button"
              disabled={differences.some((key) => !choices[key])}
              onClick={applyComparison}
            >
              Apply reviewed choices
            </Button>
          ) : (
            <p data-feedback="notice" role="alert" className="workspace-alert">
              This event is now {latest.status}. It cannot be edited. Your draft
              is retained in this browser session.
            </p>
          )}
        </section>
      )}
      <div className="tournament-setup__layout"><form
        onSubmit={(e) => {
          e.preventDefault();
          if (last) void submit();
          else setStep(step + 1);
        }}
      >
        <fieldset
          disabled={
            busy ||
            !can(tournament ? 'tournaments.update' : 'tournaments.create')
          }
        >
          {step === 0 && (
            <section className="workspace-section">
              <h2>Event details</h2>
              <label className="workspace-field">
                <span>Name</span>
                <Input
                  required
                  maxLength={200}
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                />
              </label>
              <label className="workspace-field">
                <span>Description</span>
                <textarea
                  className="input"
                  rows={4}
                  maxLength={5000}
                  value={form.description}
                  onChange={(e) => set('description', e.target.value)}
                />
              </label>
              {check('Allow spectators', form.allowSpectators, (value) =>
                set('allowSpectators', value)
              )}
              <p className="text-sm text-slate-500">
                Changes to spectator access apply immediately to new joins and reconnects. Viewers already in a game can finish watching that game.
              </p>
            </section>
          )}
          {!paused && step === 1 && (
            <section className="workspace-section">
              <h2>Schedule</h2>
              <p className="text-sm text-slate-500 mb-5">
                Your timezone:{' '}
                {Intl.DateTimeFormat().resolvedOptions().timeZone}. Players see
                their local time.
              </p>
              <div className="grid sm:grid-cols-3 gap-5">
                {(
                  [
                    'registrationStart',
                    'registrationEnd',
                    'tournamentStart',
                  ] as const
                ).map((key, i) => (
                  <label className="workspace-field" key={key}>
                    <span>
                      {
                        [
                          'Registration opens',
                          'Registration closes',
                          'Tournament starts',
                        ][i]
                      }
                    </span>
                    <Input
                      type="datetime-local"
                      required
                      value={form[key]}
                      onChange={(e) => set(key, e.target.value)}
                    />
                  </label>
                ))}
              </div>
              <div className="border-t border-slate-200 pt-5 mt-5">
                <h3 className="font-medium mb-4">Playing windows and attendance</h3>
                {form.operationsPolicy ? <OperationsPolicyFields value={form.operationsPolicy} onChange={value => set('operationsPolicy', value)} /> : <Button variant="secondary" type="button" onClick={() => set('operationsPolicy', operationsPreset('live', Intl.DateTimeFormat().resolvedOptions().timeZone))}>Enable operations rules</Button>}
              </div>
              {check(
                'Count this tournament toward event achievements',
                form.progressionEligible,
                (value) => set('progressionEligible', value),
                form.bankPolicy === 'ordinary' || !!tournament &&
                  (tournament.status !== 'upcoming' ||
                    Date.parse(tournament.registrationStart) <= Date.now())
              )}
              <p className="text-sm text-slate-500">
                Eligible matches can earn XP either way. This setting locks when registration opens.
              </p>
            </section>
          )}
          {!paused && step === 2 && (
            <section className="workspace-section">
              <h2>Competition rules</h2>
              <div className="grid sm:grid-cols-2 gap-5">
                <label className="workspace-field"><span>Who qualifies</span>
                  <Select disabled={form.bankPolicy==='ordinary'} value={form.eligibilityMode} onChange={e => {
                    set('eligibilityMode', e.target.value as typeof form.eligibilityMode);
                    if (e.target.value === 'top_n') {
                      const capacity = tournament?.bracketSize ?? 128;
                      set('bracketSize', capacity);
                      fitQualificationToBracket(capacity);
                      set('seedingMode', 'mmr');
                      set('botPolicy', { enabled: false, fillOnStart: false, replaceMissingBeforeMatch: false });
                    }
                  }}>
                    <option value="open">Open entry</option><option value="mmr_range">Rating range</option><option value="top_n">Top N eligible players</option><option value="selected">Selected players only</option><option value="mixed">Invitations + public places</option>
                  </Select>
                </label>
                <label className="workspace-field"><span>{form.eligibilityMode==='selected'?'Seeding rating source':'Entry rating source'}</span>
                  <Select value={form.ratingSource} onChange={e=>set('ratingSource',e.target.value as typeof form.ratingSource)}><option value="global">Global rating</option><option value="topic">Specified topic rating</option></Select>
                </label>
                {form.ratingSource==='topic' && <label className="workspace-field"><span>Qualification topic</span><Select value={form.ratingTopic} onChange={e=>set('ratingTopic',e.target.value)}><option value="">Choose a leaf topic</option>{categories.filter(c=>!categories.some(child=>child.parentId===c.id)).map(c=><option key={c.id} value={c.categoryKey}>{c.name}</option>)}</Select></label>}
                <label className="workspace-field"><span>Match rating</span><Select disabled={form.bankPolicy==='ordinary'} value={form.matchRatingMode} onChange={e=>set('matchRatingMode',e.target.value as typeof form.matchRatingMode)}><option value="topic_policy">Use gameplay topic policy</option><option value="unrated">Unrated event games</option></Select></label>
              </div>
              {(form.eligibilityMode==='selected' || form.eligibilityMode==='mixed') && <div className="workspace-section">
                <h3>Invitations and check-in</h3>
                <p className="text-sm text-slate-500">Choose players on the event page after saving. Invited players accept, then check in. Extra check-ins join an ordered waitlist. Reserved places stay reserved; bots are disabled. Entry rules lock when invitations are sent.</p>
                <div className="grid sm:grid-cols-3 gap-4 mt-4">
                  {form.eligibilityMode==='mixed' && <label className="workspace-field"><span>Reserved invitation places</span><Input type="number" min={1} max={form.bracketSize-1} value={Number(form.qualificationRules.reservedSlots)} onChange={e=>set('qualificationRules',{...form.qualificationRules,reservedSlots:Number(e.target.value)})}/><small>{form.bracketSize-Number(form.qualificationRules.reservedSlots)} public places use the rating range below.</small></label>}
                  {([['acceptBy','Accept invitation by'],['checkInDeadline','Check-in deadline']] as const).map(([key,label])=><label className="workspace-field" key={key}><span>{label}</span><Input type="datetime-local" required value={localDate(String(form.qualificationRules[key]))} onChange={e=>set('qualificationRules',{...form.qualificationRules,[key]:e.target.value?new Date(e.target.value).toISOString():''})}/></label>)}
                </div>
              </div>}
              {form.eligibilityMode==='top_n' && <div className="workspace-section">
                <h3>Frozen qualification list</h3>
                <p>Standalone tournaments use current ranked records. For a season final, use <Link to="/seasons">Seasons</Link>.</p>
                {unsupportedSource && <div role="alert">
                  <p>The saved qualification source “{String(form.qualificationRules.seasonId)}” is unavailable.</p>
                  <Button type="button" variant="secondary" onClick={() => set('qualificationRules', {
                    ...form.qualificationRules, seasonId: rankedQualificationSource,
                  })}>Use current ranked records</Button>
                </div>}
                <p className="text-sm text-slate-500">Allow time to check in after registration opens and the snapshot is captured. Check-in must close by registration close.</p>
                <p className="text-sm text-slate-500">Gameplay content is chosen separately. Qualifying games need at least 3 questions, with both humans answering at least 80% without invalid-answer flags. Eligible accounts are ranked by rating, tracked distinct opponents (up to 64), wins, then stable user ID. The actual committed database snapshot determines qualification; delayed results do not count retroactively. Reserves must check in before the same deadline and fill unclaimed places in ranking order. Bots are disabled.</p>
                <div className="grid sm:grid-cols-3 gap-4">
                  {([['topN','Qualified players',2,form.bracketSize],['reserveCount','Reserve players',0,1000],['minGames','Minimum human games',1,100000],['minOpponents','Minimum distinct opponents',1,64],['activityDays','Active in previous days',1,365],['minParticipants','Minimum to start',2,form.qualificationRules.topN]] as const).map(([key,label,min,max])=><label key={key} className="workspace-field"><span>{label}</span><Input type="number" min={min} max={Number(max)} value={Number(form.qualificationRules[key])} onChange={e=>set('qualificationRules',{...form.qualificationRules,[key]:Number(e.target.value)})}/></label>)}
                  {([['cutoffAt','Scheduled snapshot'],['checkInDeadline','Check-in deadline']] as const).map(([key,label])=><label key={key} className="workspace-field"><span>{label}</span><Input type="datetime-local" required value={localDate(String(form.qualificationRules[key]))} onChange={e=>set('qualificationRules',{...form.qualificationRules,[key]:e.target.value?new Date(e.target.value).toISOString():''})}/></label>)}
                </div>
              </div>}
              {check('Overtime: 3, then 5, then 7 extra questions',form.overtimeEnabled,value=>set('overtimeEnabled',value))}
              <p className="text-sm text-slate-500">The frozen question bank must include 15 reserve questions per topic. A remaining tie waits for an explicit replay; seed alone never decides a winner.</p>
              <div className="grid sm:grid-cols-2 gap-5">
                <label className="workspace-field">
                  <span>Format</span>
                  <Select
                    aria-label="Format"
                    value={form.format}
                    onChange={(e) => set('format', e.target.value)}
                  >
                    <option value="single_elimination">
                      Single elimination
                    </option>
                    <option value="double_elimination">
                      Double elimination
                    </option>
                  </Select>
                </label>
                <label className="workspace-field">
                  <span>Bracket size</span>
                  <Select
                    aria-label="Bracket size"
                    disabled={!!tournament}
                    value={form.bracketSize}
                    onChange={(e) => {
                      const size = Number(e.target.value);
                      set('bracketSize', size);
                      if (topNMode) fitQualificationToBracket(size);
                    }}
                  >
                    {[8, 16, 32, 64, 128].map((size) => (
                      <option key={size}>{size}</option>
                    ))}
                  </Select>
                </label>
                <label className="workspace-field">
                  <span>Seeding</span>
                  <Select
                    aria-label="Seeding"
                    disabled={topNMode}
                    value={form.seedingMode}
                    onChange={(e) => set('seedingMode', e.target.value)}
                  >
                    <option value="mmr">{topNMode ? 'Frozen qualification order' : 'By rating'}</option>
                    <option value="random_opening_round">
                      Random opening round
                    </option>
                    <option value="manual">Manual seeds</option>
                  </Select>
                </label>
                {(form.eligibilityMode==='mmr_range'||form.eligibilityMode==='mixed') && numeric('minMmr', 'Minimum rating', 0, 10000)}
                {(form.eligibilityMode==='mmr_range'||form.eligibilityMode==='mixed') && numeric('maxMmr', 'Maximum rating', 0, 10000)}
              </div>
              <h3 className="font-semibold mb-3">Matches per round</h3>
              <div className="grid sm:grid-cols-3 gap-4">
                {(
                  [
                    'winners',
                    ...(form.format === 'double_elimination' ? ['losers'] : []),
                  ] as ('winners' | 'losers')[]
                ).flatMap((group) =>
                  bestOf[group].map((value, i) => (
                    <label className="workspace-field" key={group + i}>
                      <span>
                        {group === 'winners' ? 'Main' : 'Lower'} round {i + 1}
                      </span>
                      <Select
                        value={value}
                        onChange={(e) => {
                          const next = {
                            ...bestOf,
                            [group]: [...bestOf[group]],
                          };
                          next[group][i] = Number(e.target.value) as 1 | 3 | 5;
                          set('bestOfByRound', next);
                        }}
                      >
                        {BEST_OF_OPTIONS.map((n) => (
                          <option value={n} key={n}>
                            Best of {n}
                          </option>
                        ))}
                      </Select>
                    </label>
                  ))
                )}
                {(['opening', 'grand_final'] as const)
                  .filter((key) =>
                    key === 'opening'
                      ? form.seedingMode === 'random_opening_round'
                      : form.format === 'double_elimination'
                  )
                  .map((key) => (
                    <label className="workspace-field" key={key}>
                      <span>
                        {key === 'opening' ? 'Opening round' : 'Grand final'}
                      </span>
                      <Select
                        value={bestOf[key]}
                        onChange={(e) =>
                          set('bestOfByRound', {
                            ...bestOf,
                            [key]: Number(e.target.value) as 1 | 3 | 5,
                          })
                        }
                      >
                        {BEST_OF_OPTIONS.map((n) => (
                          <option value={n} key={n}>
                            Best of {n}
                          </option>
                        ))}
                      </Select>
                    </label>
                  ))}
              </div>
              {form.format === 'double_elimination' &&
                check(
                  'Grand final bracket reset',
                  form.grandFinalReset,
                  (value) => set('grandFinalReset', value)
                )}
            </section>
          )}
          {!paused && step === 3 && (
            <section className="workspace-section">
              <h2>Question bank</h2>
              <label className="workspace-field mb-4"><span>Question source</span><Select value={form.bankPolicy} onChange={e => {
                const bankPolicy = e.target.value as 'private' | 'ordinary';
                setForm(previous => ({ ...previous, bankPolicy, category: '', questionPoolIds: [],
                  ...(bankPolicy === 'ordinary' ? { matchRatingMode: 'unrated', eligibilityMode: 'open', progressionEligible: false, rewards: {} } : {}) }));
              }}><option value="private">Private competition questions</option><option value="ordinary">Ordinary questions for a casual event</option></Select></label>
              <p className="text-sm text-slate-500 mb-4">{form.bankPolicy === 'ordinary'
                ? 'Players may have seen these questions. Casual events use open entry, unrated games and no placement rewards.'
                : 'Previously public questions and public copies are excluded from private competitions.'}</p>
              <div className="grid sm:grid-cols-3 gap-5">
                <label className="workspace-field">
                  <span>Topic</span>
                  <Select
                    aria-label="Topic"
                    value={form.category}
                    onChange={(e) => setForm(previous => ({...previous, category: e.target.value, questionPoolIds: []}))}
                  >
                    <option value="">{form.bankPolicy === 'ordinary' ? 'Choose a public topic' : 'Mixed tournament-only topics'}</option>
                    {categories.filter(c => c.isActive && Boolean(c.tournamentOnly || c.effectiveTournamentOnly) === (form.bankPolicy === 'private')).map((c) => (
                      <option key={c.id} value={c.categoryKey}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
                {numeric('questionCount', 'Questions per match', 1, 1000)}
                {numeric(
                  'timePerQuestionSeconds',
                  'Answer time (seconds)',
                  5,
                  200
                )}
              </div>
              <label className="workspace-field">
                <span>Content selection</span>
                <Select
                  aria-label="Content selection"
                  value={customPool ? 'custom' : 'bank'}
                  onChange={(e) => {setCustomPool(e.target.value === 'custom');if(e.target.value!=='custom')set('questionPoolIds',[]);}}
                >
                  <option value="bank">Use the topic bank</option>
                  <option value="custom">Select a custom pool</option>
                </Select>
              </label>
              {customPool && (
                <QuestionPoolPicker key={form.bankPolicy+form.category} fixedCategory={form.category || undefined} bankPolicy={form.bankPolicy}
                  value={form.questionPoolIds}
                  onChange={(ids) => set('questionPoolIds', ids)}
                />
              )}
              {readiness.data && <BankCounts data={readiness.data}/>}
              {readiness.data && !readiness.data.ready && <p role="status">{readiness.data.errors.join(' ')}</p>}
              <p className="text-sm text-slate-500 mt-5">
                Content is checked again and frozen when the event starts. Later
                question edits cannot change a running event.
              </p>
            </section>
          )}
          {!paused && step === 4 && (
            <section className="workspace-section">
              <h2>Bots and rewards</h2>
              {['top_n','selected','mixed'].includes(form.eligibilityMode) && <p className="text-sm text-slate-500 mb-4">Bots are disabled for this entry mode. Unfilled places receive byes.</p>}
              <label className="workspace-field">
                <span>Bot settings</span>
                <Select
                  aria-label="Bot settings"
                  disabled={['top_n','selected','mixed'].includes(form.eligibilityMode)}
                  value={
                    Object.keys(form.botPolicy).length ? 'custom' : 'global'
                  }
                  onChange={(e) =>
                    set(
                      'botPolicy',
                      e.target.value === 'global'
                        ? {}
                        : {
                            enabled: true,
                            fillOnStart: true,
                            replaceMissingBeforeMatch: true,
                            botMmr: 1850,
                          }
                    )
                  }
                >
                  <option value="global">Inherit global settings</option>
                  <option value="custom">Customize this tournament</option>
                </Select>
              </label>
              {!!Object.keys(form.botPolicy).length && !['top_n','selected','mixed'].includes(form.eligibilityMode) && (
                <div className="mb-6">
                  {(
                    [
                      'enabled',
                      'fillOnStart',
                      'replaceMissingBeforeMatch',
                      'skipMmrBonusWhenBotInfluenced',
                    ] as const
                  ).map((key, i) => (
                    <label className="workspace-field" key={key}>
                      <span>{['Enable bots','Fill empty slots at start','Replace missing players','Skip rating rewards for bot-influenced results'][i]}</span>
                      <Select aria-label={['Enable bots','Fill empty slots at start','Replace missing players','Skip rating rewards for bot-influenced results'][i]}
                        value={form.botPolicy[key]===undefined?'inherit':String(form.botPolicy[key])}
                        onChange={e=>{const next={...form.botPolicy};if(e.target.value==='inherit')delete next[key];else next[key]=e.target.value==='true';set('botPolicy',next);}}>
                        <option value="inherit">Inherit global setting</option><option value="true">Enabled</option><option value="false">Disabled</option>
                      </Select>
                    </label>
                  ))}
                  <label className="workspace-field mt-3">
                    <span>Bot rating</span>
                    <Input
                      type="number"
                      min={0}
                      max={10000}
                      placeholder="Inherit global rating"
                      value={form.botPolicy.botMmr===undefined?'':Number(form.botPolicy.botMmr)}
                      onChange={e=>{const next={...form.botPolicy};if(e.target.value==='')delete next.botMmr;else next.botMmr=Number(e.target.value);set('botPolicy',next);}}
                    />
                  </label>
                  <p className="text-sm text-slate-500">
                    Other bot difficulty settings continue to inherit their
                    current global values until the event starts.
                  </p>
                </div>
              )}
              <h3 className="font-semibold mb-4">{prizeField==='mmr_bonus'?'Legacy rating rewards':'Competition point rewards'}</h3>
              <div className="grid sm:grid-cols-3 gap-4">
                {['1st', '2nd', '3rd', 'top8', 'participant'].map((key) => (
                  <label className="workspace-field" key={key}>
                    <span>
                      {key === 'top8'
                        ? 'Top 8'
                        : key === 'participant'
                          ? 'Participation'
                          : key}{' '}
                      · {prizeField==='mmr_bonus'?'MMR':'competition points'}
                    </span>
                    <Input
                      type="number"
                      min={0}
                      max={10000}
                      disabled={form.bankPolicy==='ordinary'} value={Number(form.rewards[key]?.[prizeField]) || 0}
                      onChange={(e) =>
                        set('rewards', {
                          ...form.rewards,
                          [key]: { ...form.rewards[key], [prizeField]: Number(e.target.value) },
                        })
                      }
                    />
                    {Boolean(form.rewards[key]?.coins || form.rewards[key]?.badge) && (
                      <small className="text-slate-500">
                        Existing reward: {[
                          form.rewards[key]?.coins ? `${form.rewards[key].coins} coins` : '',
                          form.rewards[key]?.badge ? `badge ${form.rewards[key].badge}` : '',
                        ].filter(Boolean).join(' · ')}
                      </small>
                    )}
                  </label>
                ))}
              </div>
            </section>
          )}
          {last && (
            <section className="workspace-section">
              <h2>Review {form.name || 'your event'}</h2>
              <dl className="grid sm:grid-cols-2 gap-5 text-sm">
                <div>
                  <dt className="text-slate-500">Format</dt>
                  <dd>
                    {form.bracketSize} players ·{' '}
                    {form.format.replaceAll('_', ' ')}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Questions</dt>
                  <dd>
                    {form.questionCount} per match ·{' '}
                    {form.timePerQuestionSeconds}s each
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Registration</dt>
                  <dd>
                    {form.registrationStart.replace('T', ' ')} →{' '}
                    {form.registrationEnd.replace('T', ' ')}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Starts</dt>
                  <dd>
                    {form.tournamentStart.replace('T', ' ')} (
                    {Intl.DateTimeFormat().resolvedOptions().timeZone})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Rewards</dt>
                  <dd>{Object.entries(form.rewards).map(([place, reward]) => {
                    const parts = [
                      reward.mmr_bonus ? `+${reward.mmr_bonus} MMR` : '',
                      reward.competition_points ? `+${reward.competition_points} competition points` : '',
                      reward.coins ? `${reward.coins} coins` : '',
                      reward.badge ? `badge ${reward.badge}` : '',
                    ].filter(Boolean);
                    return parts.length ? <span className="block" key={place}>{place}: {parts.join(' · ')}</span> : null;
                  })}</dd>
                </div>
              </dl>
              {!!issues.length && (
                <ul className="workspace-alert list-disc pl-8 mt-5">
                  {issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {!paused && form.operationsPolicy && (step === 1 || last) && <section className="workspace-section" aria-live="polite">
            <h2>Calendar preview</h2>
            {calendarPreview.isFetching ? <p>Checking playing hours and series duration…</p> : calendarPreview.error ? <p data-feedback="notice" role="alert" className="text-red-700">{getErrorMessage(calendarPreview.error, "Couldn’t preview the schedule. Check the playing hours.")}</p> : calendarPreview.data ? <>
              <p className="text-sm text-slate-500">{calendarPreview.data.policy.timezone} · {calendarPreview.data.waves} playing waves · minimum window {calendarPreview.data.minimumWindowMinutes} minutes</p>
              {form.operationsPolicy.mode === 'live' && <p className="text-sm text-slate-500">Live rounds open as soon as earlier results and minimum rest allow. These windows reserve the full time allowance.</p>}
              <ol className="divide-y divide-slate-200">{calendarPreview.data.windows.map((w, i) => <li className="py-2 text-sm" key={i}>{roundLabel(w)} · {new Date(w.opensAt).toLocaleString(undefined, { timeZone: calendarPreview.data!.policy.timezone })} – {new Date(w.closesAt).toLocaleTimeString(undefined, { timeZone: calendarPreview.data!.policy.timezone })}</li>)}</ol>
            </> : <p>Enter the event dates to preview its calendar.</p>}
          </section>}
          {!paused && (step === 3 || last) && (
            <section className="workspace-section" aria-live="polite">
              <h2>Content preflight</h2>
              {readiness.isFetching ? (
                <p>Checking the current question bank…</p>
              ) : readiness.error ? (
                <p data-feedback="notice" role="alert">{getErrorMessage(readiness.error, "Couldn’t verify the question bank. Refresh to retry.")}</p>
              ) : (
                readiness.data && (
                  <>
                    <p
                      className={
                        readiness.data.ready
                          ? 'text-emerald-700'
                          : 'text-amber-800'
                      }
                    >
                      {readiness.data.ready ? 'Ready' : 'Needs attention'} ·{' '}
                      {readiness.data.available} eligible questions
                    </p>
                    <BankCounts data={readiness.data} />
                    {readiness.data.errors.map((message) => (
                      <p className="text-sm text-red-700 mt-2" key={message}>
                        {message}
                      </p>
                    ))}
                    <div className="mt-3 flex flex-wrap gap-3 text-sm">
                      {readiness.data.topics.map((topic) => (
                        <span
                          key={topic.category}
                          className={
                            topic.ready ? 'text-slate-600' : 'text-amber-800'
                          }
                        >
                          {topic.category}: {topic.count}
                          {!topic.ready && ' (excluded)'}
                        </span>
                      ))}
                    </div>
                  </>
                )
              )}
            </section>
          )}
          <div className="workspace-actions">
            <Button
              type="button"
              variant="secondary"
              disabled={step === 0}
              onClick={() => setStep(step - 1)}
            >
              Previous
            </Button>
            <Button
              type="submit"
              disabled={
                last && (!!issues.length || (!paused && !readiness.data?.ready))
              }
            >
              {busy
                ? 'Saving…'
                : last
                  ? tournament
                    ? 'Save tournament'
                    : 'Create tournament'
                  : 'Continue'}
            </Button>
            <span className="text-xs text-slate-500">
              {dirty
                ? 'Draft kept in this browser session'
                : 'No unsaved changes'}
            </span>
          </div>
        </fieldset>
      </form>
      {!embedded && <aside className="tournament-setup__preview" aria-label="Tournament draft summary"><span className="tournament-eyebrow">Event preview</span><h2>{form.name || 'Your next tournament'}</h2><p>{form.bracketSize} places · {form.format.replaceAll('_',' ')}</p>
        <div className="tournament-format-preview" aria-hidden="true"><div><i/><i/><i/><i/></div><div><i/><i/></div><div><i/></div><span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 3h8v7a4 4 0 0 1-8 0V3Zm0 2H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4M12 14v5m-4 2h8m-7-2h6"/></svg></span></div>
        <p className="tournament-preview-note">Format illustration · player assignments follow registration</p>
        <dl><div><dt>Registration</dt><dd>{form.registrationStart ? form.registrationStart.replace('T',' · ') : 'Set opening time'}</dd></div><div><dt>Starts</dt><dd>{form.tournamentStart ? form.tournamentStart.replace('T',' · ') : 'Set start time'}</dd></div><div><dt>Question bank</dt><dd>{form.questionCount} questions · {form.timePerQuestionSeconds}s each</dd></div><div><dt>Spectators</dt><dd>{form.allowSpectators ? 'Allowed' : 'Disabled'}</dd></div></dl>
        <p className="tournament-preview-note">{dirty ? 'Draft kept in this browser session' : 'No unsaved changes'}</p>
      </aside>}
      </div></div>
    </div>
  );
}
