export interface LocalChatDraft { body: string; replyToId?: string; updatedAt: number; draftEpoch: number }
export type LocalChatDrafts = Record<string, LocalChatDraft>;
const key = (owner: string) => 'bk-chat-drafts:v1:' + owner;
const peerId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function loadChatDrafts(owner: string): { drafts: LocalChatDrafts; failed: boolean } {
  try {
    const raw = localStorage.getItem(key(owner));
    if (!raw) return { drafts: {}, failed: false };
    if (raw.length > 250000) throw new Error('Draft storage too large');
    const saved = JSON.parse(raw);
    if (saved.version !== 1 || !saved.entries || typeof saved.entries !== 'object' || Array.isArray(saved.entries)) throw new Error('Invalid draft storage');
    const drafts: LocalChatDrafts = {};
    for (const [peer, value] of Object.entries(saved.entries)) {
      const draft = value as LocalChatDraft;
      if (!peerId.test(peer) || !draft || typeof draft.body !== 'string' || draft.body.length > 2000
        || !Number.isFinite(draft.updatedAt) || !Number.isSafeInteger(draft.draftEpoch) || draft.draftEpoch < 0
        || (draft.replyToId != null && (typeof draft.replyToId !== 'string' || !draft.replyToId || draft.replyToId.length > 100))) throw new Error('Invalid draft');
      drafts[peer] = { body: draft.body, updatedAt: draft.updatedAt, draftEpoch: draft.draftEpoch,
        ...(draft.replyToId ? { replyToId: draft.replyToId } : {}) };
    }
    return { drafts: Object.fromEntries(Object.entries(drafts).sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, 50)), failed: false };
  } catch { return { drafts: {}, failed: true }; }
}

// Write one conversation at a time so another tab's unrelated draft is preserved.
// Writes are synchronous: navigation and lifecycle changes have no pending save to flush.
export function saveChatDraft(owner: string, peer: string, draft: LocalChatDraft | null): boolean {
  try {
    const saved = loadChatDrafts(owner);
    if (saved.failed) return false;
    if (draft && (draft.body || draft.replyToId)) saved.drafts[peer] = draft;
    else delete saved.drafts[peer];
    const entries = Object.fromEntries(Object.entries(saved.drafts).sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, 50));
    if (Object.keys(entries).length) localStorage.setItem(key(owner), JSON.stringify({ version: 1, entries }));
    else localStorage.removeItem(key(owner));
    return true;
  } catch { return false; }
}
export function clearChatDrafts(owner: string): boolean {
  try { localStorage.removeItem(key(owner)); return true; } catch { return false; }
}
