export type AnnouncementLanguage = 'en' | 'uz';
export type AnnouncementText = Record<AnnouncementLanguage, string>;
export type AnnouncementPurpose = 'update' | 'tournament' | 'season' | 'content' | 'tip' | 'maintenance' | 'achievement';
export interface AnnouncementAction { kind: 'screen' | 'topic' | 'tournament' | 'season'; target: string; label: AnnouncementText }
export interface AnnouncementImage { id: string; alt: AnnouncementText }
export interface AnnouncementDocument {
  purpose: AnnouncementPurpose;
  title: AnnouncementText;
  body: AnnouncementText;
  images: AnnouncementImage[];
  actions: AnnouncementAction[];
  audience: { kind: 'everyone' | 'users' | 'tournament' | 'season'; id?: string; userIds?: string[] };
  startsAt: string | null;
  endsAt: string | null;
  popup: boolean;
}
export interface PlayerAnnouncement {
  id: string; revision: number; document: Omit<AnnouncementDocument, 'audience'>;
  publishedAt: string; viewedAt: string | null; dismissedAt: string | null; popupAt: string | null; expired: boolean;
}
export interface AdminAnnouncement {
  id: string; revision: number; document: AnnouncementDocument; published: AnnouncementDocument | null;
  publishedRevision: number | null; withdrawn: boolean; updatedAt: string; publishedAt: string | null; views: number; clicks: number;
}
export function announcementLanguage(language: string): AnnouncementLanguage { return language.startsWith('uz') ? 'uz' : 'en'; }
export function announcementText(text: AnnouncementText, language: AnnouncementLanguage): string { return text[language] || text.en || text.uz || ''; }
export function announcementSummary(body: string): string {
  return announcementBlocks(body)
    .map(block => block.lines.map(line => line.map(part => part.text).join('')).join(' '))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}
/** Short previews never replace the complete, safely formatted message. */
export function announcementPreviewText(body: string): string | null {
  const summary = announcementSummary(body);
  if (Array.from(summary).length <= 140) return null;
  const preview = Array.from(summary).slice(0, 90).join('');
  const boundary = preview.lastIndexOf(' ');
  return (boundary > 60 ? preview.slice(0, boundary) : preview).replace(/[.,;:!?]+$/, '') + '…';
}
export function announcementStatus(item: AdminAnnouncement, now = Date.now()): string {
  if (item.withdrawn) return 'Withdrawn';
  if (!item.published) return 'Draft';
  if (item.published.endsAt && Date.parse(item.published.endsAt) <= now) return 'Expired';
  if (item.published.startsAt && Date.parse(item.published.startsAt) > now) return 'Scheduled';
  return 'Published';
}
export function announcementError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('ANNOUNCEMENT_STALE')) return 'Someone updated this announcement. Reopen its latest version before saving.';
  if (message.includes('ANNOUNCEMENT_EXPIRED')) return 'Choose an expiry time in the future.';
  if (message.includes('ANNOUNCEMENT_USER_UNAVAILABLE')) return 'A selected player is no longer available. Review the audience.';
  if (/ANNOUNCEMENT_(COMPETITION|ACTION)_UNAVAILABLE/.test(message)) return 'A selected destination is unavailable. Review the audience and buttons.';
  if (message.includes('ANNOUNCEMENT_IMAGE_UNAVAILABLE')) return 'An image is unavailable. Upload it again.';
  if (message.includes('ANNOUNCEMENT_INVALID')) return 'Complete both languages, image descriptions and valid destinations. Expiry must follow the start time.';
  if (message.includes('ANNOUNCEMENT_REQUEST_CONFLICT')) return 'This save conflicts with an earlier request. Reload the latest version.';
  return 'Could not save this announcement. Your changes are still here. Try again.';
}
/** Deliberately small formatting grammar: paragraphs, bullets, strong and emphasis.
 * All returned strings are rendered as text nodes, including HTML and links. */
export function announcementBlocks(body: string) {
  return body.split(/\n\s*\n/).filter(Boolean).map(paragraph => {
    const lines = paragraph.split('\n');
    const list = lines.every(line => /^[-•]\s+/.test(line));
    return { list, lines: (list ? lines.map(line => line.replace(/^[-•]\s+/, '')) : [paragraph]).map(line =>
      line.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/g).filter(Boolean).map(value =>
        value.startsWith('**') && value.endsWith('**') ? { kind: 'strong', text: value.slice(2, -2) }
          : value.startsWith('*') && value.endsWith('*') ? { kind: 'em', text: value.slice(1, -1) }
          : { kind: 'text', text: value })) };
  });
}
