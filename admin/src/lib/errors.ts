function sanitizeErrorMessage(message: string): string {
  if (!message) return 'Unknown error';
  const normalized = message.toLowerCase();
  const seasonRecovery: Record<string,string> = {
    SEASON_PREVIEW_EXPIRED: 'This season review expired. Choose Refresh review, check the results, then schedule again.',
    SEASON_REVIEW_CHANGED: 'The season, final or question bank changed after review. Choose Refresh review to check the current setup before scheduling.',
    SEASON_PUBLICATION_BLOCKED: 'Scheduling was blocked by a current readiness check. Choose Refresh review to see the exact blockers and repair actions.',
    SEASON_REVISION_CONFLICT: 'This season was changed in another session. Refresh season, then choose Load latest setup before reviewing again.',
    CHAMPIONSHIP_REVISION_CONFLICT: 'The final was changed in another session. Refresh season, then choose Load latest setup before reviewing again.',
    SEASON_EXISTING_FINAL_REQUIRES_ADVANCED: 'This season already has a saved final. Open the Final workspace to manage it; keep that final selected in Setup.',
    SEASON_INVALID_DURATION: 'Season duration must be 7–90 days. Adjust Starts or Ends, then review again.',
    CHAMPIONSHIP_INVALID_DATES: 'The final dates are invalid. Set Invitations close before Final starts, and Final ends after Final starts or leave it empty.',
  };
  for (const [code,recovery] of Object.entries(seasonRecovery)) if (message.includes(code)) return recovery;

  if (normalized.includes('championship end must cover every scheduled round')) {
    return 'The final ends before all scheduled rounds finish. Extend its end time or leave it empty to follow the tournament schedule.';
  }
  const roundMinimum = message.match(/Round window too short; allow at least (\d+) minutes/i);
  if (roundMinimum) return `Round window is too short. Open Schedule, check-in and appeals and set Round window to at least ${roundMinimum[1]} minutes, then review again.`;
  if (normalized.includes('playing hours cannot') || normalized.includes('start inside its daily playing hours')) return 'The daily playing hours cannot fit this final. Open Schedule, check-in and appeals, extend Daily opening/closing to fit a full round, and place Final starts inside those hours.';
  if (normalized.includes('invalid tournament operations policy')) return 'A schedule setting is outside its allowed range. Open Schedule, check-in and appeals, correct the marked values, then review again.';
  if (normalized.includes('rpc function not found')) {
    return 'This admin feature is unavailable on the current server build.';
  }
  return message;
}

export function getErrorMessage(err: unknown): string {
  if (!err) return 'Unknown error';
  if (typeof err === 'string') return sanitizeErrorMessage(err);
  if (err instanceof Error) return sanitizeErrorMessage(err.message || 'Unknown error');

  if (typeof err === 'object') {
    const maybeMessage = (err as { message?: unknown }).message;
    if (typeof maybeMessage === 'string' && maybeMessage.length > 0) return sanitizeErrorMessage(maybeMessage);

    const maybeError = (err as { error?: unknown }).error;
    if (typeof maybeError === 'string' && maybeError.length > 0) return sanitizeErrorMessage(maybeError);
  }

  try {
    return sanitizeErrorMessage(JSON.stringify(err));
  } catch {
    return 'Unknown error';
  }
}
