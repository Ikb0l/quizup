import type { CommunityImage } from '../shared/types/community';
export interface CommunityDraft { title: string; body: string; topicId: string; language: 'en' | 'uz' | 'und'; revision?: number; requestId: string; signature?: string; images?: CommunityImage[] }
const prefix = 'quizup:community:draft:';
export function readCommunityDraft(owner: string, destination: string): CommunityDraft | null {
  try { const d = JSON.parse(localStorage.getItem(prefix + owner + ':' + destination) || 'null'); return d && typeof d.body === 'string' && typeof d.title === 'string' && typeof d.requestId === 'string' ? d : null; } catch { return null; }
}
export function saveCommunityDraft(owner: string, destination: string, draft: CommunityDraft | null) {
  try { const key = prefix + owner + ':' + destination; if (draft) localStorage.setItem(key, JSON.stringify({ title: draft.title, body: draft.body, topicId: draft.topicId, language: draft.language, revision: draft.revision, requestId: draft.requestId, signature: draft.signature, images: (draft.images || []).slice(0, 4).map(({ id, width, height, alt }) => ({ id, width, height, alt })) })); else localStorage.removeItem(key); return true; } catch { return false; }
}
export function clearCommunityDraftIfUnchanged(owner: string, destination: string, submitted: CommunityDraft): boolean {
  const current = readCommunityDraft(owner, destination);
  if (!current || current.requestId !== submitted.requestId || current.signature !== submitted.signature) return false;
  return saveCommunityDraft(owner, destination, null);
}
export function prepareCommunityDraft(draft: CommunityDraft): CommunityDraft {
  const signature = JSON.stringify([draft.title.trim(), draft.body.trim(), draft.topicId, draft.language, draft.revision, (draft.images || []).map(image => [image.id, image.alt])]);
  return { ...draft, signature, requestId: draft.signature === signature ? draft.requestId : crypto.randomUUID() };
}
