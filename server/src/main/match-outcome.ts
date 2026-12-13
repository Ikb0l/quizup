// Only an explicitly played or awarded result may settle a bracket. Keep the
// historical aliases readable when recovering reports from older runtimes.
export const REPORTABLE_MATCH_REASONS = [
  'completed', 'normal', 'questions_complete', 'tiebreak_required',
  'forfeit', 'surrender', 'disconnect', 'afk', 'no_show',
];

export function isReportableMatchOutcome(reason?: string): boolean {
  return REPORTABLE_MATCH_REASONS.indexOf(reason || 'completed') >= 0;
}
