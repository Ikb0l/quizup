import { fairPlayReviewRequestSchema, type FairPlayReviewRequest } from './contracts';

function key(actorId: string, caseId: string) { return `admin:fair-play:operation:${actorId}:${caseId}`; }
export function readPendingReview(actorId: string, caseId: string): FairPlayReviewRequest | null {
  try {
    const raw = sessionStorage.getItem(key(actorId, caseId));
    const parsed = raw && fairPlayReviewRequestSchema.safeParse(JSON.parse(raw));
    return parsed && parsed.success && parsed.data.id === caseId ? parsed.data : null;
  } catch { return null; }
}
export function savePendingReview(actorId: string, request: FairPlayReviewRequest) {
  sessionStorage.setItem(key(actorId, request.id), JSON.stringify(request));
}
export function clearPendingReview(actorId: string, caseId: string) {
  try { sessionStorage.removeItem(key(actorId, caseId)); } catch { /* The committed server receipt remains authoritative. */ }
}
