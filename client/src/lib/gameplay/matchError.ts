// Known match rules have specific recovery copy. Other errors use playerErrorText.
export function matchErrorCopy(error: string | null): { key?: string } {
  if (!error) return { key: 'feedback.match' };
  if (/ranked (?:play is|matches are) paused for maintenance/i.test(error)) return { key: 'matchUi.rankedMaintenance' };
  if (error.includes('RANKED_ELIGIBILITY_UNAVAILABLE')) return { key: 'results.rankedEligibilityUnavailable' };
  if (error.includes('RANKED_ACCOUNT_INELIGIBLE')) return { key: 'results.rankedAccountUnavailable' };
  if (/selected (?:category|topic) is no longer|selected topic is outside|do not share the chosen rating mode|select an active category/i.test(error)) {
    return { key: 'playPicker.selectionChanged' };
  }
  if (/search is already active|search.*another session/i.test(error)) return { key: 'matchUi.searchAlreadyActive' };
  if (/cancell?ation|cancel.*confirmed|clear the old search|being prepared/i.test(error)) return { key: 'matchUi.searchCleanupPending' };
  if (/search superseded|search session changed|search was cancelled/i.test(error)) return { key: 'matchUi.searchChanged' };
  if (/not enough (?:eligible |unique )?questions|question pool.*empty|no (?:eligible |playable )?questions/i.test(error)) return { key: 'feedback.questionsUnavailable' };
  return {};
}
