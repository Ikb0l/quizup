import { formatRankedResetStage } from '../domains/jobs/rankedReset';
import { errorText } from '../../../lib/uiFeedback';
import '../domains/operations/operations.css';
import { gameNumberErrors, miniAppLinkError } from '../../../server/src/shared/game-setting-rules';
import { presetCountdownSeconds, presetRevealDelayMs } from '../../../server/src/shared/match-pacing';
import { NumberField } from '../domains/gameSettings/NumberField';
import { MatchFeedbackSettings } from '../domains/gameSettings/MatchFeedbackSettings';
import { normalizeFeedbackPolicy, feedbackPolicyErrors, type MatchFeedbackPolicy } from '../domains/gameSettings/matchFeedback';
import { RankedConductSettings } from '../domains/gameSettings/RankedConductSettings';
import { DEFAULT_CONDUCT_POLICY, conductPolicyErrors, type RankedConductPolicy } from '../domains/gameSettings/conductPolicy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getErrorMessage } from '../lib/errors';
import { confirmAction } from '../lib/confirm';
import { useRBAC } from '../hooks/useRBAC';
import { useGameSettingsQuery, useUpdateGameSettingsMutation } from '../domains/gameSettings/api';
import {
  fetchRankedResetStatus,
  useContinueRankedResetMutation,
  useStartRankedResetMutation,
} from '../domains/jobs/api';
import { Button, PageHeader } from '../components/ui';
import { WorkspaceSectionNav } from '../components/ui/WorkspaceSectionNav';

interface TournamentBotDifficultyProfile {
  baseAccuracy: number;
  minAccuracy: number;
  maxAccuracy: number;
  roundAccuracyBonus: number;
  minDelayMs: number;
  maxDelayMs: number;
  roundDelayReductionMs: number;
  nearMissChance: number;
}

interface TournamentBotPolicy {
  enabled: boolean;
  fillOnStart: boolean;
  replaceMissingBeforeMatch: boolean;
  botMmr: number;
  skipMmrBonusWhenBotInfluenced: boolean;
  difficulty: TournamentBotDifficultyProfile;
}

type RankedFlowPreset = 'classic' | 'balanced' | 'turbo';
type PracticeFlowPreset = 'classic' | 'fast' | 'turbo';
type TournamentFlowPreset = 'classic' | 'balanced' | 'fast' | 'turbo';

interface FlowPacingProfiles {
  rankedPreset: RankedFlowPreset;
  tournamentPreset: TournamentFlowPreset;
  practicePreset: PracticeFlowPreset;
  revealDelayMs?: number | null;
  questionReadMs?: number | null;
  roundIntroMs?: number | null;
}

interface MatchPacingProfile {
  preset: string;
  countdownSeconds: number;
  revealDelayMs: number;
  questionReadMs?: number;
  roundIntroMs?: number;
  revealSuspenseMs: number;
  revealRevealMs: number;
  revealEffectsMs: number;
  revealScoresMs: number;
  roundPulseEnabled: boolean;
  roundPulseStartDelayMs: number;
  roundPulseCompleteDelayMs: number;
}

interface FlowPacingResolved {
  ranked: MatchPacingProfile;
  practice: MatchPacingProfile;
  tournament: MatchPacingProfile;
}

interface GameSettingsResponse {
  rankedConductPolicy?: RankedConductPolicy;
  matchFeedback?: MatchFeedbackPolicy;
  configRevision?: number;
  questionsPerMatch?: number;
  questionsPerMatchNormal?: number;
  questionsPerMatchVocabulary?: number;
  maxQuestionsPerMatchNormal?: number;
  maxQuestionsPerMatchVocabulary?: number;
  timePerQuestion?: number;
  flowPacingProfiles?: {
    tournamentPreset: string;
    rankedPreset: string;
    practicePreset: string;
    revealDelayMs?: number | null;
  questionReadMs?: number | null;
  roundIntroMs?: number | null;
  };
  flowPacingResolved?: FlowPacingResolved;
  communityAlertsEnabled?: boolean;
  communityOnlineThreshold?: number;
  communityOnlineCooldownMinutes?: number;
  communityDispatchBatchSize?: number;
  telegramDispatchPerRun?: number;
  telegramMiniappDeeplinkBase?: string;
  tournamentBotPolicy?: TournamentBotPolicy;
  tournamentBotEnabled?: boolean;
  tournamentBotFillOnStart?: boolean;
  tournamentBotReplaceMissingBeforeMatch?: boolean;
  tournamentBotMmr?: number;
  tournamentBotSkipMmrBonusWhenBotInfluenced?: boolean;
  tournamentBotBaseAccuracy?: number;
  tournamentBotMinAccuracy?: number;
  tournamentBotMaxAccuracy?: number;
  tournamentBotRoundAccuracyBonus?: number;
  tournamentBotMinDelayMs?: number;
  tournamentBotMaxDelayMs?: number;
  tournamentBotRoundDelayReductionMs?: number;
  tournamentBotNearMissChance?: number;
}

interface GameSettings {
  rankedConductPolicy: RankedConductPolicy;
  matchFeedback: MatchFeedbackPolicy;
  questionsPerMatchNormal: number;
  questionsPerMatchVocabulary: number;
  maxQuestionsPerMatchNormal: number;
  maxQuestionsPerMatchVocabulary: number;
  timePerQuestion: number;
  flowPacingProfiles: FlowPacingProfiles;
  flowPacingResolved: FlowPacingResolved | null;
  communityAlertsEnabled: boolean;
  communityOnlineThreshold: number;
  communityOnlineCooldownMinutes: number;
  communityDispatchBatchSize: number;
  telegramDispatchPerRun: number;
  telegramMiniappDeeplinkBase: string;
  tournamentBotPolicy: TournamentBotPolicy;
}

interface RankedResetProgress {
  playersProcessed: number;
  playersTotal: number;
  playersProjected?: number;
  categoryBoardsProcessed: number;
  categoryBoardsTotal: number;
  categoryRecordsDeleted: number;
  matchHistoryRowsDeleted: number;
}

interface RankedResetTotals {
  players: number;
  categoryLeaderboards: number;
}

type RankedResetStatusValue = string;

interface RankedResetJobStatus {
  jobId: string;
  status: RankedResetStatusValue;
  stage: string;
  reason: string;
  createdAt: number | null;
  updatedAt: number | null;
  completedAt: number | null;
  totals: RankedResetTotals;
  progress: RankedResetProgress;
  error: string | null;
  failingStep?: string | null;
}

const RANKED_RESET_CONFIRM_TEXT = 'RESET RANKED DATA';
const RANKED_RESET_SUSPENDED = false;

const DEFAULT_BOT_POLICY: TournamentBotPolicy = {
  enabled: true,
  fillOnStart: true,
  replaceMissingBeforeMatch: true,
  botMmr: 1850,
  skipMmrBonusWhenBotInfluenced: true,
  difficulty: {
    baseAccuracy: 0.9,
    minAccuracy: 0.72,
    maxAccuracy: 0.985,
    roundAccuracyBonus: 0.012,
    minDelayMs: 900,
    maxDelayMs: 2800,
    roundDelayReductionMs: 110,
    nearMissChance: 0.72,
  },
};

const DEFAULT_FLOW_PACING_PROFILES: FlowPacingProfiles = {
  rankedPreset: 'balanced',
  tournamentPreset: 'classic',
  practicePreset: 'turbo',
  revealDelayMs: null,
};
const SETTINGS_SECTION_LINKS = [
  { id: 'settings-match', label: 'Match rules', description: 'Questions and answer time' },
  { id: 'settings-flow', label: 'Match pacing', description: 'Countdowns and round flow' },
  { id: 'settings-feedback', label: 'Match feedback', description: 'Streaks, speed and effects' },
  { id: 'settings-conduct', label: 'Ranked conduct', description: 'Reconnect and penalties' },
  { id: 'settings-alerts', label: 'Notifications', description: 'Community and Telegram' },
  { id: 'settings-bots', label: 'Tournament bots', description: 'Participation and rewards' },
  { id: 'settings-bot-difficulty', label: 'Bot difficulty', description: 'Accuracy and reaction time' },
  { id: 'settings-danger', label: 'Ranked reset', description: 'Maintenance controls' },
] as const;

function formatRankedResetStatus(status: RankedResetStatusValue): string {
  if (status === 'in_progress') return 'In Progress';
  if (status === 'completed') return 'Completed';
  if (status === 'failed') return 'Failed';
  if (status === 'retryable_failure') return 'Retryable failure';
  if (status === 'pending') return 'Pending';
  return 'Unknown';
}

function normalizeFlowPacingProfiles(input: unknown): FlowPacingProfiles {
  const source = input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Partial<FlowPacingProfiles>)
    : {};
  const rankedRaw = String(source.rankedPreset || '').trim().toLowerCase();
  const practiceRaw = String(source.practicePreset || '').trim().toLowerCase();
  const tournamentRaw = String(source.tournamentPreset || '').trim().toLowerCase();
  return {
    revealDelayMs: source.revealDelayMs ?? null,
    ...(source.questionReadMs !== undefined ? { questionReadMs: source.questionReadMs } : {}),
    ...(source.roundIntroMs !== undefined ? { roundIntroMs: source.roundIntroMs } : {}),
    rankedPreset:
      rankedRaw === 'classic' || rankedRaw === 'balanced' || rankedRaw === 'turbo'
        ? (rankedRaw as RankedFlowPreset)
        : DEFAULT_FLOW_PACING_PROFILES.rankedPreset,
    practicePreset:
      practiceRaw === 'classic' || practiceRaw === 'fast' || practiceRaw === 'turbo'
        ? (practiceRaw as PracticeFlowPreset)
        : DEFAULT_FLOW_PACING_PROFILES.practicePreset,
    tournamentPreset:
      tournamentRaw === 'classic' || tournamentRaw === 'balanced' || tournamentRaw === 'fast' || tournamentRaw === 'turbo'
        ? (tournamentRaw as TournamentFlowPreset)
        : DEFAULT_FLOW_PACING_PROFILES.tournamentPreset,
  };
}

function revealDelaySeconds(value: number | null | undefined): string {
  return value == null ? '' : String(value / 1000);
}

function parseRevealDelaySeconds(value: string, badInput = false): number | null | undefined {
  if (badInput) return undefined;
  if (!value.trim()) return null;
  const seconds = Number(value);
  const milliseconds = seconds * 1000;
  const rounded = Math.round(milliseconds);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 10 || Math.abs(milliseconds - rounded) > 0.000001) {
    return undefined;
  }
  return rounded;
}

function normalizeBotPolicy(input: GameSettingsResponse): TournamentBotPolicy {
  const policy = input.tournamentBotPolicy;
  if (policy && typeof policy === 'object') {
    return {
      ...DEFAULT_BOT_POLICY,
      ...policy,
      difficulty: {
        ...DEFAULT_BOT_POLICY.difficulty,
        ...(policy.difficulty || {}),
      },
    };
  }

  return {
    enabled: input.tournamentBotEnabled ?? DEFAULT_BOT_POLICY.enabled,
    fillOnStart: input.tournamentBotFillOnStart ?? DEFAULT_BOT_POLICY.fillOnStart,
    replaceMissingBeforeMatch:
      input.tournamentBotReplaceMissingBeforeMatch ?? DEFAULT_BOT_POLICY.replaceMissingBeforeMatch,
    botMmr: input.tournamentBotMmr ?? DEFAULT_BOT_POLICY.botMmr,
    skipMmrBonusWhenBotInfluenced:
      input.tournamentBotSkipMmrBonusWhenBotInfluenced ??
      DEFAULT_BOT_POLICY.skipMmrBonusWhenBotInfluenced,
    difficulty: {
      baseAccuracy: input.tournamentBotBaseAccuracy ?? DEFAULT_BOT_POLICY.difficulty.baseAccuracy,
      minAccuracy: input.tournamentBotMinAccuracy ?? DEFAULT_BOT_POLICY.difficulty.minAccuracy,
      maxAccuracy: input.tournamentBotMaxAccuracy ?? DEFAULT_BOT_POLICY.difficulty.maxAccuracy,
      roundAccuracyBonus:
        input.tournamentBotRoundAccuracyBonus ?? DEFAULT_BOT_POLICY.difficulty.roundAccuracyBonus,
      minDelayMs: input.tournamentBotMinDelayMs ?? DEFAULT_BOT_POLICY.difficulty.minDelayMs,
      maxDelayMs: input.tournamentBotMaxDelayMs ?? DEFAULT_BOT_POLICY.difficulty.maxDelayMs,
      roundDelayReductionMs:
        input.tournamentBotRoundDelayReductionMs ??
        DEFAULT_BOT_POLICY.difficulty.roundDelayReductionMs,
      nearMissChance: input.tournamentBotNearMissChance ?? DEFAULT_BOT_POLICY.difficulty.nearMissChance,
    },
  };
}

function normalizeGameSettingsState(input?: GameSettingsResponse | null): GameSettings {
  const data = input || {};
  const legacyQuestionsPerMatch = data.questionsPerMatch ?? 7;

  return {
    questionsPerMatchNormal: data.questionsPerMatchNormal ?? legacyQuestionsPerMatch,
    questionsPerMatchVocabulary: data.questionsPerMatchVocabulary ?? legacyQuestionsPerMatch,
    maxQuestionsPerMatchNormal: data.maxQuestionsPerMatchNormal ?? 50,
    maxQuestionsPerMatchVocabulary: data.maxQuestionsPerMatchVocabulary ?? 300,
    timePerQuestion: data.timePerQuestion ?? 15,
    rankedConductPolicy: data.rankedConductPolicy || { ...DEFAULT_CONDUCT_POLICY, cooldownMinutes: [...DEFAULT_CONDUCT_POLICY.cooldownMinutes] },
    flowPacingProfiles: normalizeFlowPacingProfiles(data.flowPacingProfiles),
    flowPacingResolved: data.flowPacingResolved ?? null,
    matchFeedback: normalizeFeedbackPolicy(data.matchFeedback),
    communityAlertsEnabled: data.communityAlertsEnabled ?? true,
    communityOnlineThreshold: data.communityOnlineThreshold ?? 2,
    communityOnlineCooldownMinutes: data.communityOnlineCooldownMinutes ?? 60,
    communityDispatchBatchSize: data.communityDispatchBatchSize ?? 200,
    telegramDispatchPerRun: data.telegramDispatchPerRun ?? 25,
    telegramMiniappDeeplinkBase: data.telegramMiniappDeeplinkBase ?? '',
    tournamentBotPolicy: normalizeBotPolicy(data),
  };
}

export default function GameSettingsPage() {
  const [activeSection, setActiveSection] = useState('settings-match');
  const { canPerform } = useRBAC();
  const gameSettingsQuery = useGameSettingsQuery();
  const updateGameSettingsMutation = useUpdateGameSettingsMutation();
  const startRankedResetMutation = useStartRankedResetMutation();
  const continueRankedResetMutation = useContinueRankedResetMutation();
  const [settings, setSettings] = useState<GameSettings>(() => normalizeGameSettingsState(null));
  const feedbackEditor = useRef<{ focusFirstInvalid: () => void }>(null);
  const currentSettings = useRef(settings);
  currentSettings.current = settings;
  const [revealDelayInput, setRevealDelayInput] = useState('');
  const [revealDelayBadInput, setRevealDelayBadInput] = useState(false);
  const revealDelayEdited = useRef(false);
  const lastSnapshot = useRef<GameSettings>(normalizeGameSettingsState(null));
  const baselineRevision = useRef<number | null>(null);
  const settingsSaveAttempt = useRef<{ signature: string; id: string } | null>(null);
  const saveInFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [rankedResetReason, setRankedResetReason] = useState('');
  const [rankedResetConfirmText, setRankedResetConfirmText] = useState('');
  const [rankedResetJob, setRankedResetJob] = useState<RankedResetJobStatus | null>(null);
  const [rankedResetMessage, setRankedResetMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const canResetAllRankedData = canPerform('reset_all_ranked_data');
  const baselineSettings = useMemo(
    () => normalizeGameSettingsState(gameSettingsQuery.data || null),
    [gameSettingsQuery.data],
  );

  useEffect(() => {
    if (!gameSettingsQuery.data || saveInFlight.current) {
      return;
    }
    const incoming = normalizeGameSettingsState(gameSettingsQuery.data);
    const previous = lastSnapshot.current;
    const preserveReveal = revealDelayEdited.current;
    const hasUnsavedInput = preserveReveal || JSON.stringify(currentSettings.current) !== JSON.stringify(previous);
    setSettings((current) => {
      return hasUnsavedInput || JSON.stringify(current) !== JSON.stringify(previous)
        ? { ...current, flowPacingResolved: incoming.flowPacingResolved }
        : incoming;
    });
    if (!hasUnsavedInput) {
      lastSnapshot.current = incoming;
      baselineRevision.current = gameSettingsQuery.data.configRevision;
      setRevealDelayInput(revealDelaySeconds(incoming.flowPacingProfiles.revealDelayMs));
      setRevealDelayBadInput(false);
    }
  }, [gameSettingsQuery.data]);

  useEffect(() => {
    if (!gameSettingsQuery.error || saveInFlight.current) {
      return;
    }
    setMessage(current => current?.type === 'error' ? current : { type: 'error', text: getErrorMessage(gameSettingsQuery.error, 'Refresh to load game settings.') });
  }, [gameSettingsQuery.error]);

  useEffect(() => {
    if (!canResetAllRankedData) {
      return;
    }
    void loadRankedResetStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canResetAllRankedData]);

  async function loadRankedResetStatus(): Promise<void> {
    try {
      const status = await fetchRankedResetStatus();
      setRankedResetJob(status);
      setRankedResetMessage(status ? null : { type: 'info', text: 'No ranked reset has been run yet.' });
      if (status && !RANKED_RESET_SUSPENDED && status.status === 'in_progress' && status.stage !== 'drain_matches' && status.jobId && !continueRankedResetMutation.isPending) {
        void continueRankedReset(status.jobId);
      }
    } catch (error) {
      const normalized = errorText(error).toLowerCase();
      if (normalized.includes('no ranked reset job found')) {
        return;
      }
      setRankedResetMessage({
        type: 'error',
        text: getErrorMessage(error, 'Couldn’t check the reset. Choose Refresh Status.'),
      });
    }
  }

  async function continueRankedReset(jobId: string): Promise<void> {
    if (!jobId) {
      return;
    }

    try {
      setRankedResetMessage({ type: 'info', text: 'Checking active games and updating rankings…' });
      const status = await continueRankedResetMutation.mutateAsync(jobId);
      setRankedResetJob(status);
      if (status.status === 'completed') {
        setRankedResetMessage({
          type: 'success',
          text: 'Ranked reset completed successfully.',
        });
        return;
      }

      if (status.status === 'failed' || status.status === 'retryable_failure') {
        setRankedResetMessage({
          type: 'error',
          text: getErrorMessage(status.error, 'Ranked reset paused. Check its current stage.'),
        });
        return;
      }

      setRankedResetMessage({
        type: 'info',
        text: status.stage === 'drain_matches'
          ? 'Waiting for active games to finish. Continue the reset once they end.'
          : 'Ranked reset is still in progress. Click Continue to keep processing.',
      });
    } catch (error) {
      setRankedResetMessage({
        type: 'error',
        text: getErrorMessage(error, 'Choose Refresh Status to check reset progress.'),
      });
    }
  }

  async function handleStartRankedReset(): Promise<void> {
    if (!canResetAllRankedData) {
      return;
    }

    const reason = rankedResetReason.trim();
    setRankedResetMessage(null);
    if (reason.length < 10) {
      setRankedResetMessage({ type: 'error', text: 'Reason must be at least 10 characters.' });
      return;
    }
    if (reason.length > 500) {
      setRankedResetMessage({ type: 'error', text: 'Use at most 500 characters.' });
      return;
    }
    if (rankedResetConfirmText.trim() !== RANKED_RESET_CONFIRM_TEXT) {
      setRankedResetMessage({
        type: 'error',
        text: `Type "${RANKED_RESET_CONFIRM_TEXT}" exactly to unlock reset.`,
      });
      return;
    }

    const confirmed = await confirmAction({
      title: 'Reset all ranked data?',
      message:
        'This resets ratings and ranked qualification, hides past ranked history, and clears topic leaderboards.\n' +
        'Run this only in a maintenance window with no active matches.',
      confirmLabel: 'Start reset',
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }

    try {
      setRankedResetMessage(null);
      const started = await startRankedResetMutation.mutateAsync({
        reason,
        confirmText: rankedResetConfirmText.trim(),
        maintenanceConfirmed: true,
      });
      setRankedResetJob(started);
      setRankedResetConfirmText('');
      setRankedResetMessage({
        type: started.status === 'completed' ? 'success' : started.status === 'retryable_failure' ? 'error' : 'info',
        text: started.status === 'completed'
          ? 'Ranked reset completed successfully.'
          : started.status === 'retryable_failure' ? 'Reset paused. Check the stage below and retry.'
          : 'Reset started. Continue after active games end.',
      });
    } catch (error) {
      setRankedResetMessage({
        type: 'error',
        text: getErrorMessage(error, 'Reset unconfirmed. Check its status before retrying.'),
      });
    }
  }

  function formatResetTimestamp(value: number | null): string {
    if (!value) {
      return 'n/a';
    }
    try {
      return new Date(value).toLocaleString();
    } catch {
      return String(value);
    }
  }

  function focusInvalid() {
    if (!invalidSection) return;
    setActiveSection(invalidSection);
    requestAnimationFrame(() => {
      if (invalidSection === 'settings-feedback') feedbackEditor.current?.focusFirstInvalid();
      else document.querySelector<HTMLElement>(`#${invalidSection} [aria-invalid="true"]`)?.focus();
    });
  }

  async function handleSave() {
    if (saveInFlight.current) return;
    if (invalidSection) {
      focusInvalid();
      return;
    }
    const revealDelayMs = parseRevealDelaySeconds(revealDelayInput, revealDelayBadInput);
    if (revealDelayMs === undefined) {
      setMessage({ type: 'error', text: 'Enter a time from 0 to 10 seconds, or leave it blank for preset timing.' });
      return;
    }
    if (baselineRevision.current === null) {
      setMessage({ type: 'error', text: 'Load the current settings revision before saving.' });
      return;
    }
    saveInFlight.current = true;
    setSaving(true);
    try {
      setMessage(null);

      const policy = settings.tournamentBotPolicy;
      const update = {
        expectedConfigRevision: baselineRevision.current,
        questionsPerMatch: settings.questionsPerMatchNormal,
        questionsPerMatchNormal: settings.questionsPerMatchNormal,
        questionsPerMatchVocabulary: settings.questionsPerMatchVocabulary,
        maxQuestionsPerMatchNormal: settings.maxQuestionsPerMatchNormal,
        maxQuestionsPerMatchVocabulary: settings.maxQuestionsPerMatchVocabulary,
        timePerQuestion: settings.timePerQuestion,
        rankedConductPolicy: settings.rankedConductPolicy,
        matchFeedback: settings.matchFeedback,
        flowPacingProfiles: { ...settings.flowPacingProfiles, revealDelayMs },
        communityAlertsEnabled: settings.communityAlertsEnabled,
        communityOnlineThreshold: settings.communityOnlineThreshold,
        communityOnlineCooldownMinutes: settings.communityOnlineCooldownMinutes,
        communityDispatchBatchSize: settings.communityDispatchBatchSize,
        telegramDispatchPerRun: settings.telegramDispatchPerRun,
        telegramMiniappDeeplinkBase: settings.telegramMiniappDeeplinkBase,
        tournamentBotPolicy: policy,
        // Backward compatibility for older server builds that still expect flat fields.
        tournamentBotEnabled: policy.enabled,
        tournamentBotFillOnStart: policy.fillOnStart,
        tournamentBotReplaceMissingBeforeMatch: policy.replaceMissingBeforeMatch,
        tournamentBotMmr: policy.botMmr,
        tournamentBotSkipMmrBonusWhenBotInfluenced: policy.skipMmrBonusWhenBotInfluenced,
        tournamentBotBaseAccuracy: policy.difficulty.baseAccuracy,
        tournamentBotMinAccuracy: policy.difficulty.minAccuracy,
        tournamentBotMaxAccuracy: policy.difficulty.maxAccuracy,
        tournamentBotRoundAccuracyBonus: policy.difficulty.roundAccuracyBonus,
        tournamentBotMinDelayMs: policy.difficulty.minDelayMs,
        tournamentBotMaxDelayMs: policy.difficulty.maxDelayMs,
        tournamentBotRoundDelayReductionMs: policy.difficulty.roundDelayReductionMs,
        tournamentBotNearMissChance: policy.difficulty.nearMissChance,
      };
      const signature = JSON.stringify(update);
      if (settingsSaveAttempt.current?.signature !== signature) {
        settingsSaveAttempt.current = { signature, id: crypto.randomUUID() };
      }
      const result = await updateGameSettingsMutation.mutateAsync({ ...update, operationId: settingsSaveAttempt.current.id });
      const refreshed = await gameSettingsQuery.refetch();
      // React Query retains cached data on a failed read. Never replace the
      // submitted draft with that old snapshot or discard its retry identity.
      if (!refreshed.isSuccess || !refreshed.data ||
          (typeof result.configRevision === 'number' && refreshed.data.configRevision < result.configRevision)) {
        setMessage({ type: 'error', text: 'Settings saved. Choose Save Settings again to verify the latest values.' });
        return;
      }
      settingsSaveAttempt.current = null;
      if (refreshed.data) {
        const saved = normalizeGameSettingsState(refreshed.data);
        revealDelayEdited.current = false;
        lastSnapshot.current = saved;
        baselineRevision.current = refreshed.data.configRevision;
        setSettings(saved);
        setRevealDelayInput(revealDelaySeconds(saved.flowPacingProfiles.revealDelayMs));
        setRevealDelayBadInput(false);
      }
      setMessage({ type: 'success', text: 'Settings saved successfully!' });
    } catch (error) {
      console.error('Error saving settings:', error);
      if (errorText(error).includes('GAME_SETTINGS_CONFLICT')) {
        void gameSettingsQuery.refetch();
        setMessage({ type: 'error', text: 'Settings changed in another admin session. Copy your edits before choosing Reset Changes.' });
      } else {
        setMessage({ type: 'error', text: getErrorMessage(error, 'Save unconfirmed. Check settings before retrying.') });
      }
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  function handleResetChanges() {
    if (saveInFlight.current) return;
    revealDelayEdited.current = false;
    settingsSaveAttempt.current = null;
    lastSnapshot.current = baselineSettings;
    baselineRevision.current = gameSettingsQuery.data?.configRevision ?? null;
    setSettings(baselineSettings);
    setRevealDelayInput(revealDelaySeconds(baselineSettings.flowPacingProfiles.revealDelayMs));
    setRevealDelayBadInput(false);
    setMessage(null);
  }

  function updateRevealDelay(value: string, badInput = false) {
    revealDelayEdited.current = true;
    setRevealDelayInput(value);
    setRevealDelayBadInput(badInput);
    const milliseconds = parseRevealDelaySeconds(value, badInput);
    if (milliseconds !== undefined) {
      setSettings((current) => ({
        ...current,
        flowPacingProfiles: { ...current.flowPacingProfiles, revealDelayMs: milliseconds },
      }));
    }
  }

  function updatePolicy<K extends keyof TournamentBotPolicy>(key: K, value: TournamentBotPolicy[K]) {
    setSettings((prev) => ({
      ...prev,
      tournamentBotPolicy: {
        ...prev.tournamentBotPolicy,
        [key]: value,
      },
    }));
  }

  function updateDifficulty<K extends keyof TournamentBotDifficultyProfile>(
    key: K,
    value: TournamentBotDifficultyProfile[K]
  ) {
    setSettings((prev) => ({
      ...prev,
      tournamentBotPolicy: {
        ...prev.tournamentBotPolicy,
        difficulty: {
          ...prev.tournamentBotPolicy.difficulty,
          [key]: value,
        },
      },
    }));
  }

  if (gameSettingsQuery.isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  const policy = settings.tournamentBotPolicy;
  const flowPacing = settings.flowPacingProfiles;
  const flowPacingResolved = settings.flowPacingResolved;
  const fieldErrors = gameNumberErrors({ ...settings, botMmr: policy.botMmr, ...policy.difficulty });
  const linkError = miniAppLinkError(settings.telegramMiniappDeeplinkBase);
  const invalidNumber = Object.keys(fieldErrors)[0];
  const revealDelayInvalid = parseRevealDelaySeconds(revealDelayInput, revealDelayBadInput) === undefined;
  const feedbackInvalid = feedbackPolicyErrors(settings.matchFeedback).length > 0;
  const conductInvalid = Object.keys(conductPolicyErrors(settings.rankedConductPolicy)).length > 0;
  const invalidSection = firstInvalidSection();
  function firstInvalidSection() {
    if (invalidNumber === 'botMmr') return 'settings-bots';
    if (invalidNumber && invalidNumber in policy.difficulty) return 'settings-bot-difficulty';
    if (invalidNumber?.startsWith('community') || invalidNumber === 'telegramDispatchPerRun') return 'settings-alerts';
    if (invalidNumber) return 'settings-match';
    if (revealDelayInvalid) return 'settings-flow';
    if (feedbackInvalid) return 'settings-feedback';
    if (conductInvalid) return 'settings-conduct';
    if (linkError) return 'settings-alerts';
    return null;
  }
  const hasUnsavedChanges = JSON.stringify(settings) !== JSON.stringify(baselineSettings) || revealDelayBadInput || revealDelayInput !== revealDelaySeconds(baselineSettings.flowPacingProfiles.revealDelayMs);
  const isRankedResetBusy = startRankedResetMutation.isPending || continueRankedResetMutation.isPending;
  const rankedResetProgress = rankedResetJob?.progress;
  const rankedResetPlayersTotal = rankedResetProgress?.playersTotal || 0;
  const rankedResetPlayersProcessed = rankedResetProgress?.playersProcessed || 0;
  const rankedResetPlayersPercent = rankedResetPlayersTotal > 0
    ? Math.min(100, Math.round((rankedResetPlayersProcessed / rankedResetPlayersTotal) * 100))
    : 0;
  const rankedResetBoardsTotal = rankedResetProgress?.categoryBoardsTotal || 0;
  const rankedResetBoardsProcessed = rankedResetProgress?.categoryBoardsProcessed || 0;
  const rankedResetBoardsPercent = rankedResetBoardsTotal > 0
    ? Math.min(100, Math.round((rankedResetBoardsProcessed / rankedResetBoardsTotal) * 100))
    : 0;

  return (
    <div className="page-shell operations-page operations-settings">
      <PageHeader
        title="Game Settings"
        subtitle="Match pacing, ranked conduct, live alerts, and tournament bot policy."
        actions={(
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={handleResetChanges} disabled={!hasUnsavedChanges || saving}>
              Reset Changes
            </Button>
            <Button onClick={handleSave} loading={saving} disabled={!!invalidSection || !gameSettingsQuery.data}>
              Save Settings
            </Button>
          </div>
        )}
      />

      <div className="settings-summary operations-metrics">
        <SettingsSummaryCard label="Normal Questions" value={fieldErrors.questionsPerMatchNormal ? '—' : String(settings.questionsPerMatchNormal)} />
        <SettingsSummaryCard label="Vocabulary Questions" value={fieldErrors.questionsPerMatchVocabulary ? '—' : String(settings.questionsPerMatchVocabulary)} />
        <SettingsSummaryCard label="Alerts" value={settings.communityAlertsEnabled ? 'Enabled' : 'Disabled'} tone={settings.communityAlertsEnabled ? 'default' : 'warning'} />
        <SettingsSummaryCard label="Tournament Bots" value={policy.enabled ? 'Enabled' : 'Disabled'} tone={policy.enabled ? 'default' : 'warning'} />
      </div>

      <div className="settings-workspace">
        <WorkspaceSectionNav items={SETTINGS_SECTION_LINKS} value={activeSection} onChange={setActiveSection} label="Settings section" />
        <fieldset disabled={saving} aria-label="Game settings editor" aria-busy={saving} className="settings-editor">
        <section id="settings-match" role="tabpanel" aria-labelledby="settings-match-tab" hidden={activeSection !== 'settings-match'}>
          <h2 className="text-lg font-semibold text-slate-900 mb-4">Match Settings</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <NumberField field="questionsPerMatchNormal" label="Default Questions (Normal Categories)"
              value={settings.questionsPerMatchNormal} error={fieldErrors.questionsPerMatchNormal}
              onChange={value => setSettings(previous => ({ ...previous, questionsPerMatchNormal: value }))} />

            <NumberField field="questionsPerMatchVocabulary" label="Default Questions (Vocabulary Categories)"
              value={settings.questionsPerMatchVocabulary} error={fieldErrors.questionsPerMatchVocabulary}
              onChange={value => setSettings(previous => ({ ...previous, questionsPerMatchVocabulary: value }))} />

            <NumberField field="maxQuestionsPerMatchNormal" label="Max Questions (Normal Categories)"
              value={settings.maxQuestionsPerMatchNormal} error={fieldErrors.maxQuestionsPerMatchNormal}
              onChange={value => setSettings(previous => ({ ...previous, maxQuestionsPerMatchNormal: value }))} />

            <NumberField field="maxQuestionsPerMatchVocabulary" label="Max Questions (Vocabulary Categories)"
              value={settings.maxQuestionsPerMatchVocabulary} error={fieldErrors.maxQuestionsPerMatchVocabulary}
              onChange={value => setSettings(previous => ({ ...previous, maxQuestionsPerMatchVocabulary: value }))} />

            <NumberField field="timePerQuestion" label="Time Per Question (seconds)"
              value={settings.timePerQuestion} error={fieldErrors.timePerQuestion}
              onChange={value => setSettings(previous => ({ ...previous, timePerQuestion: value }))} />
          </div>
          <div className="mt-6 border-t border-slate-200 pt-5">
            <h3 className="text-sm font-semibold text-slate-800">Round timeline</h3>
            <div className="operations-timeline" aria-label="Match round timing preview">
              <div><strong>{(flowPacingResolved?.ranked.questionReadMs ?? 2000) / 1000}s</strong><span>Reading</span></div>
              <div><strong>{fieldErrors.timePerQuestion ? '—' : settings.timePerQuestion + 's'}</strong><span>Answer</span></div>
              <div><strong>{revealDelayInvalid ? 'Check pacing' : revealDelayInput === '' ? 'Preset' : `${Number(revealDelayInput)}s`}</strong><span>Reveal</span></div>
            </div>
            <p className="text-xs text-slate-500">Preview of your current draft. Preset reveal timing depends on the game mode.</p>
          </div>
        </section>

        <section id="settings-flow" role="tabpanel" aria-labelledby="settings-flow-tab" hidden={activeSection !== 'settings-flow'}>
          <h2 className="text-lg font-semibold text-slate-900 mb-4">Flow Speed Presets</h2>
          <p className="text-sm text-slate-600 mb-4">
            Control how quickly rounds and reveals advance for each game mode.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="ranked-flow" className="block text-sm font-medium text-slate-700 mb-1">Ranked Flow</label>
              <select
                id="ranked-flow"
                value={flowPacing.rankedPreset}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    flowPacingProfiles: {
                      ...prev.flowPacingProfiles,
                      rankedPreset: e.target.value as RankedFlowPreset,
                    },
                  }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              >
                <option value="classic">Classic</option>
                <option value="balanced">Balanced</option>
                <option value="turbo">Turbo</option>
              </select>
            </div>

            <div>
              <label htmlFor="practice-flow" className="block text-sm font-medium text-slate-700 mb-1">Practice Flow</label>
              <select
                id="practice-flow"
                value={flowPacing.practicePreset}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    flowPacingProfiles: {
                      ...prev.flowPacingProfiles,
                      practicePreset: e.target.value as PracticeFlowPreset,
                    },
                  }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              >
                <option value="classic">Classic</option>
                <option value="fast">Fast</option>
                <option value="turbo">Turbo</option>
              </select>
            </div>

            <div>
              <label htmlFor="tournament-flow" className="block text-sm font-medium text-slate-700 mb-1">Tournament Flow</label>
              <select
                id="tournament-flow"
                value={flowPacing.tournamentPreset}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    flowPacingProfiles: {
                      ...prev.flowPacingProfiles,
                      tournamentPreset: e.target.value as TournamentFlowPreset,
                    },
                  }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              >
                <option value="classic">Classic</option>
                <option value="balanced">Balanced</option>
                <option value="fast">Fast</option>
                <option value="turbo">Turbo</option>
              </select>
            </div>
          </div>

          <div className="mt-5 border-t border-slate-200 pt-4">
            <label htmlFor="reveal-delay-seconds" className="block text-sm font-medium text-slate-700 mb-2">
              Time between rounds <span className="font-normal text-slate-500">(seconds)</span>
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id="reveal-delay-seconds"
                type="number"
                inputMode="decimal"
                min={0}
                max={10}
                step={0.001}
                value={revealDelayInput}
                onChange={(event) => updateRevealDelay(event.currentTarget.value, event.currentTarget.validity.badInput)}
                placeholder="Preset timing"
                disabled={saving}
                aria-invalid={revealDelayInvalid || undefined}
                aria-describedby={revealDelayInvalid ? 'reveal-delay-help reveal-delay-error' : 'reveal-delay-help'}
                className="w-40 max-w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 disabled:opacity-50"
              />
              <Button variant="ghost" size="sm" onClick={() => updateRevealDelay('')} disabled={saving || (revealDelayInput === '' && !revealDelayBadInput)}>
                Use preset
              </Button>
            </div>
            <p id="reveal-delay-help" className="mt-2 text-xs text-slate-600">
              Base time for showing the answer. Point animations and streak celebrations may extend it.
            </p>
            {revealDelayInvalid && <p id="reveal-delay-error" data-feedback="notice" role="alert" className="mt-2 text-sm text-red-700">Enter 0–10 seconds, or leave blank for preset timing.</p>}
          </div>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div className="text-sm font-medium text-slate-700">
              <span>Question reading time</span>
              <output aria-label="Question reading time" className="mt-2 block rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">2 seconds</output>
              <small className="mt-2 block font-normal text-slate-600">Fixed for every match. Answer choices appear after two seconds, then the full answer timer starts.</small>
            </div>
            {([
              { key: 'roundIntroMs', label: 'Round introduction', fallback: 1200, choices: [0, 800, 1200, 1600, 2000], hint: 'Topic and round number shown before each question. Zero skips the introduction.' },
            ] as const).map(({ key, label, fallback, choices, hint }) => {
              const value = flowPacing[key] ?? fallback;
              return <label key={key} className="block text-sm font-medium text-slate-700">{label}
                <select value={value} disabled={saving} onChange={event => setSettings(previous => ({ ...previous, flowPacingProfiles: { ...previous.flowPacingProfiles, [key]: Number(event.target.value) } }))} className="mt-2 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
                  {!choices.some(choice => choice === value) && <option value={value}>{value / 1000} seconds</option>}
                  {choices.map(choice => <option value={choice} key={choice}>{choice ? choice / 1000 + ' seconds' : 'Off'}</option>)}
                </select><small className="mt-2 block font-normal text-slate-600">{hint}</small>
              </label>;
            })}
          </div>

          <div className="mt-4 border-t border-slate-200 pt-3 text-sm text-slate-700" aria-live="polite">
            {(['ranked', 'practice', 'tournament'] as const).map(mode => {
              const preset = flowPacing[`${mode}Preset`];
              const saved = flowPacingResolved?.[mode];
              const unchanged = preset === baselineSettings.flowPacingProfiles[`${mode}Preset`];
              const countdown = unchanged && saved ? saved.countdownSeconds : presetCountdownSeconds(mode, preset);
              const delay = parseRevealDelaySeconds(revealDelayInput, revealDelayBadInput);
              const presetDelay = unchanged && saved && baselineSettings.flowPacingProfiles.revealDelayMs == null
                ? saved.revealDelayMs : presetRevealDelayMs(mode, preset);
              return <p key={mode}>
                {mode[0].toUpperCase() + mode.slice(1)} countdown/reveal: {countdown}s / {delay === undefined ? 'Check pacing' : (delay ?? presetDelay) + 'ms'}
              </p>;
            })}
          </div>
        </section>

        <div role="tabpanel" aria-labelledby="settings-feedback-tab" hidden={activeSection !== 'settings-feedback'}>
          <MatchFeedbackSettings ref={feedbackEditor} value={settings.matchFeedback} saving={saving} onChange={matchFeedback => setSettings(previous => ({ ...previous, matchFeedback }))}
            pacing={{ ...flowPacing, revealDelayMs: parseRevealDelaySeconds(revealDelayInput, revealDelayBadInput) ?? flowPacing.revealDelayMs }}
            answerSeconds={fieldErrors.timePerQuestion ? baselineSettings.timePerQuestion : settings.timePerQuestion}
            questions={fieldErrors.questionsPerMatchNormal ? baselineSettings.questionsPerMatchNormal : settings.questionsPerMatchNormal} />
        </div>
        <div role="tabpanel" aria-labelledby="settings-conduct-tab" hidden={activeSection !== 'settings-conduct'}>
        <RankedConductSettings value={settings.rankedConductPolicy} saving={saving}
          onChange={rankedConductPolicy => setSettings(previous => ({ ...previous, rankedConductPolicy }))} />
        </div>

        <section id="settings-alerts" role="tabpanel" aria-labelledby="settings-alerts-tab" hidden={activeSection !== 'settings-alerts'}>
          <h2 className="text-lg font-semibold text-slate-900 mb-4">Community Alerts</h2>
          <div className="space-y-4">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={settings.communityAlertsEnabled}
                onChange={(e) => setSettings((prev) => ({ ...prev, communityAlertsEnabled: e.target.checked }))}
                className="rounded border-slate-300"
              />
              Send an alert when the online count rises above the threshold
            </label>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <NumberField field="communityOnlineThreshold" label="Online threshold (players)"
                value={settings.communityOnlineThreshold} error={fieldErrors.communityOnlineThreshold}
                onChange={value => setSettings(previous => ({ ...previous, communityOnlineThreshold: value }))} />

              <NumberField field="communityOnlineCooldownMinutes" label="Cooldown (minutes)"
                value={settings.communityOnlineCooldownMinutes} error={fieldErrors.communityOnlineCooldownMinutes}
                onChange={value => setSettings(previous => ({ ...previous, communityOnlineCooldownMinutes: value }))} />

              <NumberField field="communityDispatchBatchSize" label="Dispatch Batch Size"
                value={settings.communityDispatchBatchSize} error={fieldErrors.communityDispatchBatchSize}
                onChange={value => setSettings(previous => ({ ...previous, communityDispatchBatchSize: value }))} />

              <NumberField field="telegramDispatchPerRun" label="Telegram Dispatch Per Run"
                value={settings.telegramDispatchPerRun} error={fieldErrors.telegramDispatchPerRun}
                onChange={value => setSettings(previous => ({ ...previous, telegramDispatchPerRun: value }))} />
            </div>

            <div>
              <p className="mb-4 text-sm text-slate-600">Set Telegram dispatch to 0 for inbox delivery only. This limit applies to broadcast campaigns.</p>
              <label htmlFor="telegram-deeplink" className="block text-sm font-medium text-slate-700 mb-1">
                Telegram Mini App Deeplink Base
              </label>
              <input
                type="text"
                id="telegram-deeplink"
                aria-invalid={!!linkError}
                aria-describedby={linkError ? 'telegram-link-error' : 'telegram-link-help'}
                value={settings.telegramMiniappDeeplinkBase}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    telegramMiniappDeeplinkBase: e.target.value,
                  }))
                }
                placeholder="https://t.me/your_bot?startapp={payload}"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
              />
              {linkError && <p className="mt-1 text-xs text-red-700" id="telegram-link-error">{linkError}</p>}
              <p id="telegram-link-help" className="mt-1 text-xs text-slate-500">
                Use <code>{'{payload}'}</code> placeholder, e.g. <code>https://t.me/your_bot?startapp={'{payload}'}</code>.
              </p>
            </div>
          </div>
        </section>

        <section id="settings-bots" role="tabpanel" aria-labelledby="settings-bots-tab" hidden={activeSection !== 'settings-bots'}>
          <h2 className="text-lg font-semibold text-slate-900 mb-4">Tournament Bot Policy</h2>
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={policy.enabled}
                  onChange={(e) => updatePolicy('enabled', e.target.checked)}
                  className="rounded border-slate-300"
                />
                Enable tournament bots
              </label>

              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={policy.fillOnStart}
                  onChange={(e) => updatePolicy('fillOnStart', e.target.checked)}
                  className="rounded border-slate-300"
                />
                Fill empty bracket slots on start
              </label>

              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={policy.replaceMissingBeforeMatch}
                  onChange={(e) => updatePolicy('replaceMissingBeforeMatch', e.target.checked)}
                  className="rounded border-slate-300"
                />
                Replace missing/left players before match
              </label>

              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={policy.skipMmrBonusWhenBotInfluenced}
                  onChange={(e) => updatePolicy('skipMmrBonusWhenBotInfluenced', e.target.checked)}
                  className="rounded border-slate-300"
                />
                Skip legacy MMR bonuses for players who faced a bot
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <NumberField field="botMmr" label="Bot MMR"
                value={policy.botMmr} error={fieldErrors.botMmr}
                onChange={value => updatePolicy('botMmr', value)} />
            </div>
          </div>
        </section>

        <section id="settings-bot-difficulty" role="tabpanel" aria-labelledby="settings-bot-difficulty-tab" hidden={activeSection !== 'settings-bot-difficulty'}>
          <h2 className="text-lg font-semibold text-slate-900 mb-4">Tournament Bot Difficulty</h2>
          <p className="mb-3 text-sm text-slate-600">Enter probabilities as decimals. For example, 0.75 means 75%. Bots answer on 200 ms ticks before the question timer expires.</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <NumberField field="baseAccuracy" label="Base Accuracy"
              value={policy.difficulty.baseAccuracy} error={fieldErrors.baseAccuracy}
              onChange={value => updateDifficulty('baseAccuracy', value)} />

            <NumberField field="minAccuracy" label="Min Accuracy"
              value={policy.difficulty.minAccuracy} error={fieldErrors.minAccuracy}
              onChange={value => updateDifficulty('minAccuracy', value)} />

            <NumberField field="maxAccuracy" label="Max Accuracy"
              value={policy.difficulty.maxAccuracy} error={fieldErrors.maxAccuracy}
              onChange={value => updateDifficulty('maxAccuracy', value)} />

            <NumberField field="roundAccuracyBonus" label="Round Accuracy Bonus"
              value={policy.difficulty.roundAccuracyBonus} error={fieldErrors.roundAccuracyBonus}
              onChange={value => updateDifficulty('roundAccuracyBonus', value)} />

            <NumberField field="minDelayMs" label="Min Delay (ms)"
              value={policy.difficulty.minDelayMs} error={fieldErrors.minDelayMs}
              onChange={value => updateDifficulty('minDelayMs', value)} />

            <NumberField field="maxDelayMs" label="Max Delay (ms)"
              value={policy.difficulty.maxDelayMs} error={fieldErrors.maxDelayMs}
              onChange={value => updateDifficulty('maxDelayMs', value)} />

            <NumberField field="roundDelayReductionMs" label="Round Delay Reduction (ms)"
              value={policy.difficulty.roundDelayReductionMs} error={fieldErrors.roundDelayReductionMs}
              onChange={value => updateDifficulty('roundDelayReductionMs', value)} />

            <NumberField field="nearMissChance" label="Near-Miss Chance"
              value={policy.difficulty.nearMissChance} error={fieldErrors.nearMissChance}
              onChange={value => updateDifficulty('nearMissChance', value)} />
          </div>
        </section>

        <section id="settings-danger" role="tabpanel" aria-labelledby="settings-danger-tab" hidden={activeSection !== 'settings-danger'} className="rounded-xl border border-red-200 bg-red-50 p-4 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-red-900">Danger Zone: Full Ranked Reset</h2>
            <p className="text-sm text-red-700 mt-1">
              Resets ratings and ranked qualification, hides past ranked history, and clears topic leaderboards. Frozen tournament rosters stay unchanged.
            </p>
            {RANKED_RESET_SUSPENDED && <p className="text-sm font-semibold text-red-900 mt-2" role="status">
              Ranked reset is currently unavailable.
            </p>}
          </div>

          {rankedResetMessage && (
            <div
              role={rankedResetMessage.type === 'error' ? 'alert' : 'status'}
              className={`p-3 rounded-lg text-sm ${
                rankedResetMessage.type === 'success'
                  ? 'bg-green-100 text-green-800'
                  : rankedResetMessage.type === 'info'
                    ? 'bg-blue-100 text-blue-800'
                    : 'bg-red-100 text-red-800'
              }`}
            >
              {rankedResetMessage.text}
            </div>
          )}

          {!canResetAllRankedData && (
            <p className="text-sm text-red-700">
              Only super admins can run full ranked reset.
            </p>
          )}

          {canResetAllRankedData && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="ranked-reset-reason" className="block text-sm font-medium text-red-900 mb-1">Reset reason (audit log)</label>
                  <textarea
                    id="ranked-reset-reason"
                    value={rankedResetReason}
                    onChange={e => { setRankedResetReason(e.target.value); setRankedResetMessage(null); }}
                    minLength={10}
                    maxLength={500}
                    rows={3}
                    placeholder="Explain why this global reset is needed."
                    className="w-full px-3 py-2 border border-red-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                  />
                </div>

                <div>
                  <label htmlFor="ranked-reset-confirm" className="block text-sm font-medium text-red-900 mb-1">
                    Type <code>{RANKED_RESET_CONFIRM_TEXT}</code> to confirm
                  </label>
                  <input
                    type="text"
                    id="ranked-reset-confirm"
                    value={rankedResetConfirmText}
                    onChange={e => { setRankedResetConfirmText(e.target.value); setRankedResetMessage(null); }}
                    placeholder={RANKED_RESET_CONFIRM_TEXT}
                    className="w-full px-3 py-2 border border-red-300 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                  />
                  <p className="mt-2 text-xs text-red-700">
                    Ranked play pauses immediately. Continue after existing matches drain.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <Button
                  onClick={() => void handleStartRankedReset()}
                  disabled={RANKED_RESET_SUSPENDED || isRankedResetBusy || ['in_progress', 'retryable_failure'].includes(rankedResetJob?.status || '')}
                  variant="danger"
                >
                  {startRankedResetMutation.isPending ? 'Starting...' : 'Start Full Ranked Reset'}
                </Button>
                <Button
                  onClick={() => {
                    if (rankedResetJob?.jobId) {
                      void continueRankedReset(rankedResetJob.jobId);
                    }
                  }}
                  disabled={RANKED_RESET_SUSPENDED || !rankedResetJob?.jobId || !['in_progress', 'retryable_failure'].includes(rankedResetJob?.status || '') || isRankedResetBusy}
                  variant="secondary"
                >
                  {continueRankedResetMutation.isPending ? 'Continuing...' : 'Continue Reset'}
                </Button>
                <Button
                  onClick={() => void loadRankedResetStatus()}
                  disabled={isRankedResetBusy}
                  variant="secondary"
                >
                  Refresh Status
                </Button>
              </div>
            </>
          )}

          {rankedResetJob && (
            <div className="bg-white rounded-lg border border-red-200 p-4 space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
                <p className="text-slate-700">
                  <span className="font-medium">Job:</span> {rankedResetJob.jobId}
                </p>
                <p className="text-slate-700">
                  <span className="font-medium">Status:</span> {formatRankedResetStatus(rankedResetJob.status)}
                </p>
                <p className="text-slate-700">
                  <span className="font-medium">Stage:</span> {formatRankedResetStage(rankedResetJob.stage)}
                </p>
                <p className="text-slate-700">
                  <span className="font-medium">Updated:</span> {formatResetTimestamp(rankedResetJob.updatedAt)}
                </p>
                <p className="text-slate-700">
                  <span className="font-medium">Created:</span> {formatResetTimestamp(rankedResetJob.createdAt)}
                </p>
                <p className="text-slate-700">
                  <span className="font-medium">Completed:</span> {formatResetTimestamp(rankedResetJob.completedAt)}
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-sm text-slate-700">
                  Players reset: {rankedResetPlayersProcessed} / {rankedResetPlayersTotal || rankedResetJob.totals.players}
                </p>
                <div className="h-2 rounded bg-slate-200 overflow-hidden">
                  <div className="h-full bg-red-500" style={{ width: `${rankedResetPlayersPercent}%` }} />
                </div>

                <p className="text-sm text-slate-700">
                  Category boards cleared: {rankedResetBoardsProcessed} / {rankedResetBoardsTotal || rankedResetJob.totals.categoryLeaderboards}
                </p>
                <div className="h-2 rounded bg-slate-200 overflow-hidden">
                  <div className="h-full bg-orange-500" style={{ width: `${rankedResetBoardsPercent}%` }} />
                </div>
              </div>

              <p className="text-sm text-slate-700">Global leaderboard projections: {rankedResetJob.progress.playersProjected || 0} / {rankedResetPlayersTotal}</p>
              <p className="text-sm text-slate-600">Earlier ranked history stays available for reconciliation.</p>

              {rankedResetJob.error && (
                <p className="text-sm text-red-700">
                  <span className="font-medium">Retry at {formatRankedResetStage(rankedResetJob.failingStep || rankedResetJob.stage)}</span> {getErrorMessage(rankedResetJob.error, 'Reset paused. Check its current stage.')}
                </p>
              )}
            </div>
          )}
        </section>

        </fieldset>
      </div>

      <div className="settings-policy-note" hidden={!activeSection.startsWith('settings-bot')}>
        <h3 className="text-sm font-medium text-blue-800">Note</h3>
        <p className="text-sm text-blue-700 mt-1">
          Tournaments can override these defaults. Changing defaults does not alter a draw that has already started.
        </p>
      </div>
      <div className="settings-savebar" aria-label="Save game settings">
        <div className="min-w-0 flex-1 text-sm">
          {message && (message.type === 'error' || !hasUnsavedChanges) ? <p data-feedback="notice" role={message.type === 'error' ? 'alert' : 'status'} className={message.type === 'error' ? 'text-red-700' : 'text-emerald-700'}>{message.text}</p>
            : <p className="font-medium text-slate-800">{saving ? 'Saving changes…' : hasUnsavedChanges ? 'Unsaved changes' : 'All changes saved'}</p>}
          {invalidSection && <button type="button" className="mt-1 text-left text-xs text-red-700 underline underline-offset-2"
            onClick={focusInvalid}>
            Fix the highlighted fields to save.
          </button>}
        </div>
        <div className="settings-savebar__actions">
          <Button variant="secondary" onClick={handleResetChanges} disabled={!hasUnsavedChanges || saving}>Reset Changes</Button>
          <Button onClick={handleSave} loading={saving} disabled={!!invalidSection || !gameSettingsQuery.data}>Save Settings</Button>
        </div>
      </div>
    </div>
  );
}

function SettingsSummaryCard({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string;
  tone?: 'default' | 'warning';
}) {
  return (
    <div className="operations-metric" data-tone={tone}>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-slate-900">{value}</p>
    </div>
  );
}
