import catalogue from './chat-sticker-data.json';

export interface ChatSticker {
  id: string; version: number; pack: string; assetPath: string;
  description: { en: string; uz: string }; width: number; height: number;
}
export const stickerKey = (sticker: Pick<ChatSticker, 'id' | 'version'>) => sticker.id + '@' + sticker.version;
export const bundledStickers: (ChatSticker & { keywords: string[] })[] = catalogue;
export function findChatSticker(id: string | undefined, version: number | undefined): ChatSticker | undefined {
  return bundledStickers.find(sticker => sticker.id === id && sticker.version === version);
}
