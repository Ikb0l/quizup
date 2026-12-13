// Keep the operator's form and the runtime write boundary on the same limits.
// Reading old records still uses the legacy normalization in tournament-bots.
export const GAME_NUMBER_RULES = {
  questionsPerMatchNormal: [1, 1000, 1],
  questionsPerMatchVocabulary: [1, 1000, 1],
  maxQuestionsPerMatchNormal: [1, 1000, 1],
  maxQuestionsPerMatchVocabulary: [1, 1000, 1],
  timePerQuestion: [5, 200, 1],
  communityOnlineThreshold: [1, 1000000, 1],
  communityOnlineCooldownMinutes: [1, 1440, 1],
  communityDispatchBatchSize: [10, 2000, 1],
  telegramDispatchPerRun: [0, 500, 1],
  botMmr: [0, 10000, 1],
  baseAccuracy: [0.1, 0.999, 'any'],
  minAccuracy: [0.05, 0.995, 'any'],
  maxAccuracy: [0.1, 0.999, 'any'],
  roundAccuracyBonus: [0, 0.1, 'any'],
  minDelayMs: [250, 30000, 1],
  maxDelayMs: [300, 60000, 1],
  roundDelayReductionMs: [0, 5000, 1],
  nearMissChance: [0, 1, 'any'],
} as const;

export type GameNumberField = keyof typeof GAME_NUMBER_RULES;
type GameNumbers = Partial<Record<GameNumberField, number>>;
export type GameNumberErrors = Partial<Record<GameNumberField, string>>;

export function gameNumberErrors(input: GameNumbers): GameNumberErrors {
  const errors: GameNumberErrors = {};
  for (const key of Object.keys(GAME_NUMBER_RULES) as GameNumberField[]) {
    const value = input[key];
    if (value === undefined) continue;
    const [min, max, step] = GAME_NUMBER_RULES[key];
    if (!Number.isFinite(value) || value < min || value > max || (step === 1 && !Number.isInteger(value))) {
      errors[key] = 'Enter a ' + (step === 1 ? 'whole number' : 'number') + ' from ' + min + ' to ' + max + '.';
    }
  }
  function ordered(low: GameNumberField, high: GameNumberField, message: string) {
    const a = input[low], b = input[high];
    if (!errors[low] && !errors[high] && a !== undefined && b !== undefined && a > b) errors[low] = message;
  }
  ordered('questionsPerMatchNormal', 'maxQuestionsPerMatchNormal', 'Use the normal question limit or fewer.');
  ordered('questionsPerMatchVocabulary', 'maxQuestionsPerMatchVocabulary', 'Use the vocabulary question limit or fewer.');
  ordered('minAccuracy', 'baseAccuracy', 'Minimum accuracy cannot exceed base accuracy.');
  ordered('baseAccuracy', 'maxAccuracy', 'Base accuracy cannot exceed maximum accuracy.');
  ordered('minDelayMs', 'maxDelayMs', 'Minimum delay cannot exceed maximum delay.');
  return errors;
}

export function miniAppLinkError(input: string): string | undefined {
  const base = input.trim();
  if (!base) return;
  if (base.length > 500) return 'Use 500 characters or fewer.';
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:[/?][^\s#]*)?$/i.test(base)) {
    return 'Enter an HTTPS link without spaces or a fragment.';
  }
  // The sender appends startapp when absent and fills empty values at the end.
  const parts = base.split('{payload}');
  if (parts.length > 2 || /[{}]/.test(parts.join('')) || (parts.length === 2 && !/[?&]startapp=$/.test(parts[0]))
      || (base.includes('startapp=') && !/[?&]startapp=(?:\{payload\}(?:&|$)|$)/.test(base))
      || base.split('startapp=').length > 2) {
    return 'Use a single startapp={payload} parameter or leave the link blank.';
  }
}
