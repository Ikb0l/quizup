// Runtime exceptions can include Goja stack frames in their message. Preserve
// useful content errors without showing source paths or function names to users.
export function matchErrorCopy(error: string | null): { key?: string; message?: string } {
  if (!error) return { key: 'error.defaultMessage' };
  if (error.includes('RANKED_ELIGIBILITY_UNAVAILABLE')) return { key: 'results.rankedEligibilityUnavailable' };
  if (error.includes('RANKED_ACCOUNT_INELIGIBLE')) return { key: 'results.rankedAccountUnavailable' };
  if (/search is already active|search.*another session/i.test(error)) return { key: 'matchUi.searchAlreadyActive' };
  if (/cancell?ation|cancel.*confirmed|clear the old search|being prepared/i.test(error)) return { key: 'matchUi.searchCleanupPending' };
  if (/search superseded|search session changed|search was cancelled/i.test(error)) return { key: 'matchUi.searchChanged' };
  const message = error.replace(/^\s*Error:\s*/i, '').split(/\n\s*at\s|\s+at\s+[\w.$]+\s*\(/)[0].trim();
  return message ? { message } : { key: 'error.defaultMessage' };
}
