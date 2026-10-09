// Keep the identity of an uncertain request until the server confirms a result.
// Payloads and private participant evidence are never persisted here.
function fingerprint(value: string): string {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < value.length; i++) { a = Math.imul(a ^ value.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ value.charCodeAt(i); }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)]));
  return value;
}
const memory = new Map<string, string>();
export function prepareSeasonOperation(userId: string, endpoint: string, payload: object) {
  const normalized = canonical(payload) as Record<string, unknown>;
  const key = `season-operation:${fingerprint(JSON.stringify([userId, endpoint, normalized]))}`;
  let operationId = memory.get(key);
  try { operationId ||= sessionStorage.getItem(key) || undefined; } catch { /* Memory still preserves a retry in this session. */ }
  if (!operationId) operationId = crypto.randomUUID();
  memory.set(key, operationId);
  try { sessionStorage.setItem(key, operationId); } catch { /* Storage may be unavailable in a private browser. */ }
  return { key, payload: { ...normalized, operationId } };
}
export function completeSeasonOperation(key: string) {
  memory.delete(key);
  try { sessionStorage.removeItem(key); } catch { /* No persisted identity to remove. */ }
}
