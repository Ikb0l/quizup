/** Pure presentation contract shared by the runtime, client and admin. No scoring rules live here. */
export type FeedbackMode = 'ranked' | 'practice' | 'tournament' | 'friend';
export type FeedbackIntensity = 'off' | 'subtle' | 'standard' | 'strong';
export type FeedbackPreset = 'subtle' | 'balanced' | 'energetic';
export interface FeedbackProfile {
  answerTime: boolean;
  speedLabels: boolean;
  scoreBreakdown: boolean;
  streakBadge: boolean;
  nextMilestone: boolean;
  streakCelebrations: boolean;
  portraitFire: boolean;
  leadChanges: boolean;
  personalBests: boolean;
  closeFinishes: boolean;
  bursts: boolean;
  pointTrails: boolean;
  embers: boolean;
  sound: boolean;
  soundGain: number;
  intensity: FeedbackIntensity;
  headlineHoldMs: number;
  lightningPercent: number;
  fastPercent: number;
  milestones: number[] | null;
  personalBestLimit: number;
  headlineCooldown: number;
  closeFinishPoints: number;
}
export interface MatchFeedbackPolicy {
  version: 1;
  global: FeedbackProfile;
  overrides: Partial<Record<FeedbackMode, Partial<FeedbackProfile>>>;
}
export interface FeedbackSnapshot extends FeedbackProfile { version: 1; }
export interface ScoreBreakdown { base: number; speed: number; streak: number; total: number; }

export const FEEDBACK_MODES: FeedbackMode[] = ['ranked', 'practice', 'tournament', 'friend'];
export const FEEDBACK_PRESETS: FeedbackPreset[] = ['subtle', 'balanced', 'energetic'];
export const FEEDBACK_BOOLEAN_KEYS = ['answerTime', 'speedLabels', 'scoreBreakdown', 'streakBadge', 'nextMilestone',
  'streakCelebrations', 'portraitFire', 'leadChanges', 'personalBests', 'closeFinishes', 'bursts', 'pointTrails', 'embers', 'sound'] as const;
export const FEEDBACK_NUMBER_BOUNDS = {
  soundGain: [0, 100], headlineHoldMs: [1200, 3000], lightningPercent: [1, 99], fastPercent: [2, 100],
  personalBestLimit: [1, 3], headlineCooldown: [0, 3], closeFinishPoints: [1, 500],
} as const;

export function feedbackPreset(name: FeedbackPreset = 'balanced'): FeedbackProfile {
  return {
    answerTime: true, speedLabels: true, scoreBreakdown: true, streakBadge: true, nextMilestone: true,
    streakCelebrations: true, portraitFire: true, leadChanges: name !== 'subtle', personalBests: name === 'energetic',
    closeFinishes: true, bursts: name !== 'subtle', pointTrails: name !== 'subtle', embers: name !== 'subtle', sound: true,
    // Preserve the existing mix unless an admin explicitly chooses a quieter preset.
    soundGain: name === 'subtle' ? 75 : 100,
    intensity: name === 'subtle' ? 'subtle' : name === 'energetic' ? 'strong' : 'standard',
    headlineHoldMs: name === 'energetic' ? 2400 : 2000, lightningPercent: 15, fastPercent: 30,
    milestones: null, personalBestLimit: 1, headlineCooldown: 1, closeFinishPoints: 25,
  };
}
export function defaultFeedbackPolicy(): MatchFeedbackPolicy {
  return { version: 1, global: feedbackPreset(), overrides: {} };
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function profileErrors(value: unknown, partial: boolean): string[] {
  if (!object(value)) return ['Feedback profile must be an object.'];
  const errors: string[] = [];
  const defaults = feedbackPreset();
  Object.keys(value).forEach(key => { if (!Object.prototype.hasOwnProperty.call(defaults, key)) errors.push('Unknown feedback setting: ' + key); });
  FEEDBACK_BOOLEAN_KEYS.forEach(key => {
    if ((!partial || value[key] !== undefined) && typeof value[key] !== 'boolean') errors.push(key + ' must be enabled or disabled.');
  });
  (Object.keys(FEEDBACK_NUMBER_BOUNDS) as (keyof typeof FEEDBACK_NUMBER_BOUNDS)[]).forEach(key => {
    const number = value[key], bounds = FEEDBACK_NUMBER_BOUNDS[key];
    if ((!partial || number !== undefined) && (typeof number !== 'number' || !Number.isInteger(number) || number < bounds[0] || number > bounds[1])) {
      errors.push(key + ' must be a whole number from ' + bounds[0] + ' to ' + bounds[1] + '.');
    }
  });
  if ((!partial || value.intensity !== undefined) && (typeof value.intensity !== 'string'
    || !['off', 'subtle', 'standard', 'strong'].includes(value.intensity))) errors.push('Choose a valid effect intensity.');
  const milestones = value.milestones;
  if ((!partial || milestones !== undefined) && milestones !== null && (!Array.isArray(milestones) || milestones.length < 1 || milestones.length > 20
    || milestones.some((item, index) => !Number.isInteger(item) || item < 1 || item > 1000 || (index > 0 && item <= milestones[index - 1])))) {
    errors.push('Milestones must be 1–20 increasing, unique whole numbers from 1 to 1000, or automatic.');
  }
  if (typeof value.lightningPercent === 'number' && typeof value.fastPercent === 'number' && value.lightningPercent >= value.fastPercent) errors.push('Lightning must be faster than the Fast threshold.');
  return errors;
}
export function feedbackPolicyErrors(value: unknown): string[] {
  if (!object(value) || value.version !== 1) return ['Unsupported match feedback version.'];
  const errors = Object.keys(value).filter(key => !['version', 'global', 'overrides'].includes(key)).map(key => 'Unknown feedback policy field: ' + key);
  errors.push(...profileErrors(value.global, false));
  if (!object(value.overrides)) return [...errors, 'Feedback mode overrides must be an object.'];
  const overrides = value.overrides;
  Object.keys(overrides).forEach(mode => {
    if (!FEEDBACK_MODES.includes(mode as FeedbackMode)) { errors.push('Unknown feedback mode: ' + mode); return; }
    const override = overrides[mode];
    errors.push(...profileErrors(override, true).map(error => mode + ': ' + error));
    if (object(value.global) && object(override)) errors.push(...profileErrors({ ...value.global, ...override }, false).map(error => mode + ': ' + error));
  });
  return errors;
}
export function normalizeFeedbackPolicy(value: unknown): MatchFeedbackPolicy {
  if (value == null) return defaultFeedbackPolicy();
  if (feedbackPolicyErrors(value).length) return { version: 1, global: feedbackPreset('subtle'), overrides: {} };
  return JSON.parse(JSON.stringify(value)) as MatchFeedbackPolicy;
}
export function resolveFeedback(policy: MatchFeedbackPolicy, mode: FeedbackMode): FeedbackSnapshot {
  const profile = { ...policy.global, ...policy.overrides[mode] };
  return { ...profile, milestones: profile.milestones?.slice() ?? null, version: 1 };
}
export function normalizeFeedbackSnapshot(value: unknown): FeedbackSnapshot {
  if (!object(value) || value.version !== 1) return { ...feedbackPreset(), version: 1 };
  const { version: _version, ...profile } = value;
  return { ...(profileErrors(profile, false).length ? feedbackPreset('subtle') : profile as unknown as FeedbackProfile), version: 1 };
}
export function validScoreBreakdown(value: unknown, total: number): value is ScoreBreakdown {
  if (!object(value)) return false;
  return ['base', 'speed', 'streak', 'total'].every(key => typeof value[key] === 'number' && Number.isSafeInteger(value[key]) && Number(value[key]) >= 0)
    && value.total === total && Number(value.base) + Number(value.speed) + Number(value.streak) === total;
}
/** Numeric bursts also play in short reveals; never extend the server's phase. */
export function feedbackTiming(remainingMs: number, profile: FeedbackProfile) {
  const full = Number.isFinite(remainingMs) && remainingMs >= 650;
  const leadInMs = full ? Math.min(420, remainingMs * .18) : 0;
  const entranceMs = 180, exitMs = 180;
  const holdMs = full ? Math.min(profile.headlineHoldMs, remainingMs - leadInMs - entranceMs - exitMs) : 0;
  return { full, leadInMs, entranceMs, holdMs, exitMs, durationMs: full ? entranceMs + holdMs + exitMs : 0 };
}
export function speedRecognition(timeMs: number | null | undefined, answerWindowMs: number, correct: boolean, profile: FeedbackProfile): 'lightning' | 'fast' | null {
  if (!profile.speedLabels || !correct || typeof timeMs !== 'number' || !Number.isFinite(timeMs) || timeMs < 0
    || !Number.isFinite(answerWindowMs) || answerWindowMs <= 0 || timeMs >= answerWindowMs) return null;
  const percent = timeMs / answerWindowMs * 100;
  return percent <= profile.lightningPercent ? 'lightning' : percent <= profile.fastPercent ? 'fast' : null;
}

export function closeFinishMargin(scores: number[], completed: boolean, competitive: boolean, profile: FeedbackProfile): number | null {
  if (!profile.closeFinishes || !completed || !competitive || scores.length !== 2
    || scores.some(score => !Number.isSafeInteger(score) || score < 0)) return null;
  const margin = Math.abs(scores[0] - scores[1]);
  return margin > 0 && margin <= profile.closeFinishPoints ? margin : null;
}

/** Familiar streak beats start at three, continue through the teens and then every five. */
export function feedbackMilestones(length: number, custom?: number[] | null): number[] {
  if (!Number.isSafeInteger(length) || length < 1) return [];
  if (custom) return [...new Set(custom.filter(value => Number.isSafeInteger(value) && value > 0 && value <= length))].sort((a, b) => a - b);
  if (length < 2) return [];
  const beats = [3, 5, 7, 9, 10, 11, 13, 15].filter(value => value <= length);
  for (let count = 20; count <= Math.min(length, 1000); count += 5) beats.push(count);
  if (beats.indexOf(length) < 0) beats.push(length);
  return beats;
}

/** Earned animations get a server-owned beat before the next question starts. */
export function feedbackRevealWindow(baseMs: number, snapshot: unknown, awards: { correct: boolean; scoreGained: number; streak: number; flagged?: string }[], length: number): number {
  if (!snapshot) return baseMs;
  const profile = normalizeFeedbackSnapshot(snapshot);
  if (profile.intensity === 'off') return baseMs;
  let duration = baseMs;
  for (const award of awards) {
    if (!award.correct || award.flagged || !(award.scoreGained > 0)) continue;
    if (profile.pointTrails) duration = Math.max(duration, 1300);
    if (profile.streakCelebrations && feedbackMilestones(length, profile.milestones).indexOf(award.streak) >= 0) {
      duration = Math.max(duration, profile.headlineHoldMs + 900);
    }
  }
  return duration;
}
