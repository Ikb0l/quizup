// Raw transport text is for diagnostics and for existing recovery decisions.
// Only presentation code consumes the classifications below.
export function errorText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  if ('message' in value && typeof value.message === 'string' && value.message.trim()) return value.message;
  if ('error' in value && typeof value.error === 'string') return value.error;
  return '';
}

export type FailureKind = 'rateLimited' | 'session' | 'permission' | 'connection' | 'service' | 'changed' | 'missing' | 'tooLarge';

export function retrySeconds(text: string): number | undefined {
  const match = /\b(?:in|wait(?: for)?|after)\s+(\d{1,5})\s*(?:seconds?|s)\b/i.exec(text)
    || /\b(?:COOLDOWN|COMMUNITY_RATE_LIMIT):(\d{1,5})\b/.exec(text);
  const seconds = match && Number(match[1]);
  return seconds && seconds <= 86400 ? seconds : undefined;
}

export function classifyFailure(value: unknown): FailureKind | undefined {
  const text = errorText(value);
  const status = value && typeof value === 'object' && 'status' in value ? value.status : undefined;
  if (status === 429 || /rate[ _-]limit(?: exceeded|ed)|too many (?:requests|attempts)|wait (?:for )?\d+\s*s(?:econds?)? before challeng|(?:\b|_)RATE_LIMIT\b|\bCOOLDOWN:\d+|\(429\)/i.test(text)) return 'rateLimited';
  if (status === 401 || /session (?:has )?expired|auth(?:entication)? token (?:invalid|expired)|must authenticate|not authenticated|unauthenticated|authentication required|sign in again|\(401\)/i.test(text)) return 'session';
  if (status === 403 || /permission denied|access denied|not authorized|admin access (?:required|has been revoked)|missing required (?:admin )?capability|\(403\)/i.test(text)) return 'permission';
  if (status === 413 || /payload too large|file too large|\(413\)/i.test(text)) return 'tooLarge';
  if (status === 409 || /REVISION_CONFLICT|EDIT_CONFLICT|REQUEST_CONFLICT|changed (?:in another session|since|after review)|stale revision|tournament changed|\(409\)/i.test(text)) return 'changed';
  if (status === 500 || status === 502 || status === 503 || status === 504 || /service unavailable|database unavailable|temporarily unavailable|bad gateway|gateway timeout|maintenance mode|internal server error|\(50[0234]\)/i.test(text)) return 'service';
  if (status === 408 || /^offline$|failed to fetch|fetch failed|network(?:error| error| request| response| failure)|response lost|lost response|connection (?:failed|lost|closed|failure|dropped|refused|interrupted)|\bload failed|\btimed? ?out\b|(?:device|browser|network|you are|you.re) offline|socket (?:closed|disconnected|not connected)|\(408\)/i.test(text)) return 'connection';
  if (status === 404 || /\(404\)|record not found|no longer exists/i.test(text)) return 'missing';
  return undefined;
}

// Some APIs deliberately return human-readable validation issues in successful responses.
// Keep the authored guidance, but never print a diagnostic in its place.
export function isDiagnosticText(text: string): boolean {
  return text.length > 500 || /\b[A-Z][A-Z\d]+_[A-Z\d_]+\b/.test(text)
    || /SQLSTATE|GoError|TypeError|ReferenceError|SyntaxError|\b[a-z]*(?:error|exception):|stack trace|failed to (?:exec|query) db|\bRPC\b|\bat (?:[\w.$]+\s*\(|\/)/i.test(text)
    || /https?:\/\/|\bBearer\s+\S+|(?:authorization|password|token|api[_-]?key)["']?\s*[:=]|^\s*[\[{<]|<[/!]?[a-z][^>]*>/i.test(text);
}
