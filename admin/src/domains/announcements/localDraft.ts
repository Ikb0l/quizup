import adminNakama from '../../lib/nakama';
import type { AnnouncementDocument } from '../../../../lib/announcements';
export interface LocalAnnouncementDraft {
  editing: { id: string; revision: number; publishedRevision: number | null; withdrawn: boolean };
  draft: AnnouncementDocument;
  saved: string;
  operation: { key: string; requestId: string } | null;
}
export function announcementDraftKey() {
  const owner = adminNakama.getSession()?.user_id;
  return owner ? `quizup:announcement-draft:${owner}` : null;
}
export function readLocalAnnouncementDraft(): LocalAnnouncementDraft | null {
  try {
    const key = announcementDraftKey();
    const raw = key && localStorage.getItem(key);
    if (!raw || raw.length > 250000) return null;
    const value = JSON.parse(raw) as LocalAnnouncementDraft;
    return value?.editing?.id && Number.isSafeInteger(value.editing.revision) && value.draft?.title && value.draft?.body
      && Array.isArray(value.draft.images) && Array.isArray(value.draft.actions) && value.draft.audience && typeof value.saved === 'string' ? value : null;
  } catch { return null; }
}
export function storeLocalAnnouncementDraft(value: LocalAnnouncementDraft | null) {
  try {
    const key = announcementDraftKey();
    if (!key) return;
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch { /* Native beforeunload still protects edits when browser storage is full. */ }
}
