export interface ChatExpressionPreferences {
  recentEmoji: string[]; skinTone: number; recentStickers: string[]; favoriteStickers: string[];
  lastTab: 'emoji' | 'stickers'; stickerPack: string;
}
const key = (owner: string) => 'bk-chat-expression:v1:' + owner;
export function loadChatExpressionPreferences(owner: string): { value: ChatExpressionPreferences; failed: boolean } {
  const empty: ChatExpressionPreferences = { recentEmoji: [], skinTone: 0, recentStickers: [], favoriteStickers: [], lastTab: 'emoji', stickerPack: 'faces' };
  try {
    const raw = localStorage.getItem(key(owner));
    if (!raw) return { value: empty, failed: false };
    if (raw.length > 18000) throw new Error('Invalid expression preferences');
    const saved = JSON.parse(raw);
    if (saved.version !== 1 || !Array.isArray(saved.recentEmoji) || !Number.isInteger(saved.skinTone) || saved.skinTone < 0 || saved.skinTone > 5
      || saved.recentEmoji.some((emoji: unknown) => typeof emoji !== 'string' || emoji.length > 64)) throw new Error('Invalid expression preferences');
    for (const field of ['recentStickers', 'favoriteStickers']) if (saved[field] != null && (!Array.isArray(saved[field])
      || saved[field].some((value: unknown) => typeof value !== 'string' || !/^[a-z0-9-]{1,64}@[1-9][0-9]{0,8}$/.test(value)))) throw new Error('Invalid sticker preferences');
    return { value: { recentEmoji: [...new Set<string>(saved.recentEmoji)].slice(0, 30), skinTone: saved.skinTone,
      lastTab: saved.lastTab === 'stickers' ? 'stickers' : 'emoji',
      stickerPack: ['faces', 'study', 'recent', 'favorites'].includes(saved.stickerPack) ? saved.stickerPack : 'faces',
      recentStickers: [...new Set<string>(saved.recentStickers || [])].slice(0, 30), favoriteStickers: [...new Set<string>(saved.favoriteStickers || [])].slice(0, 50) }, failed: false };
  } catch { return { value: empty, failed: true }; }
}
export function saveChatExpressionPreferences(owner: string, patch: Partial<ChatExpressionPreferences>): boolean {
  const saved = loadChatExpressionPreferences(owner);
  if (saved.failed) return false;
  const value = { ...saved.value, ...patch };
  try { localStorage.setItem(key(owner), JSON.stringify({ version: 1, ...value, recentEmoji: value.recentEmoji.slice(0, 30),
    recentStickers: value.recentStickers.slice(0, 30), favoriteStickers: value.favoriteStickers.slice(0, 50) })); return true; } catch { return false; }
}
export function clearChatExpressionPreferences(owner: string) {
  try { localStorage.removeItem(key(owner)); } catch { /* The current account's in-memory picker still unmounts on sign-out. */ }
}
