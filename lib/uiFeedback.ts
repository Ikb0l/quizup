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
  const match = /\b(?:in|wait(?: for)?|after)\s+(\d{1,5})\s*(?:seconds?|s)\b/i.exec(text);
  const seconds = match && Number(match[1]);
  return seconds && seconds <= 86400 ? seconds : undefined;
}

export function classifyFailure(value: unknown): FailureKind | undefined {
  const text = errorText(value);
  const status = value && typeof value === 'object' && 'status' in value ? value.status : undefined;
  if (status === 429 || /rate.limit(?: exceeded|ed)|too many (?:requests|attempts)|wait (?:for )?\d+\s*s(?:econds?)? before challeng|(?:^|_)RATE_LIMIT\b|\(429\)/i.test(text)) return 'rateLimited';
  if (status === 401 || /session (?:has )?expired|auth(?:entication)? token (?:invalid|expired)|must authenticate|sign in again|\(401\)/i.test(text)) return 'session';
  if (status === 403 || /permission denied|access denied|not authorized|missing required (?:admin )?capability|\(403\)/i.test(text)) return 'permission';
  if (status === 413 || /payload too large|file too large|\(413\)/i.test(text)) return 'tooLarge';
  if (status === 409 || /REVISION_CONFLICT|EDIT_CONFLICT|REQUEST_CONFLICT|changed (?:in another session|since|after review)|stale revision|tournament changed|\(409\)/i.test(text)) return 'changed';
  if (status === 502 || status === 503 || status === 504 || /service unavailable|database unavailable|temporarily unavailable|bad gateway|gateway timeout|maintenance mode|\(50[234]\)/i.test(text)) return 'service';
  if (/^offline$|failed to fetch|fetch failed|network(?:error| error| request| response| failure)|response lost|temporary network failure|connection failed|connection (?:lost|closed|failure|dropped|refused|interrupted)|load failed|timed? ?out|(?:device|browser|network|you are|you.re) offline|socket (?:closed|disconnected)/i.test(text)) return 'connection';
  if (status === 404 || /\(404\)|record not found|no longer exists/i.test(text)) return 'missing';
  return undefined;
}

// Some APIs deliberately return human-readable validation issues in successful responses.
// Keep the authored guidance, but never print a diagnostic in its place.
export function isDiagnosticText(text: string): boolean {
  return text.length > 500 || /\b[A-Z][A-Z\d]+_[A-Z\d_]+\b/.test(text)
    || /SQLSTATE|GoError|(?:^|\n)\s*(?:Error|Exception):|TypeError|ReferenceError|SyntaxError|stack trace|failed to (?:exec|query) db|Invalid RPC response|\bRPC \S+ failed|https?:\/\/|\b(?:Bearer|authorization|password|token)\s*[:=]|^\s*[\[{<]|\bat (?:[\w.$]+\s*\(|\/)/i.test(text);
}
