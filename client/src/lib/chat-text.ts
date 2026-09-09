const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function insertChatEmoji(body: string, start: number, end: number, emoji: string): { body: string; caret: number } | null {
  const boundaries = [...segmenter.segment(body)].map(segment => segment.index).concat(body.length);
  start = Math.max(0, Math.min(body.length, start)); end = Math.max(start, Math.min(body.length, end));
  if (start === end) start = end = boundaries.find(boundary => boundary >= start) ?? body.length;
  else {
    start = boundaries.filter(boundary => boundary <= start).at(-1) ?? 0;
    end = boundaries.find(boundary => boundary >= end) ?? body.length;
  }
  const next = body.slice(0, start) + emoji + body.slice(end);
  return next.length > 2000 ? null : { body: next, caret: start + emoji.length };
}
export const normalizeEmojiSearch = (value: string) => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘ʻʼ]/g, "'").trim();

// Treat a joined family, skin-tone sequence, flag or keycap as one emoji.
export function standaloneEmojiCount(body: string): number {
  const parts = [...segmenter.segment(body.trim())].map(part => part.segment).filter(part => part.trim());
  if (!parts.length || parts.length > 4) return 0;
  const pictographs = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\u200d|\ufe0f|[\u{e0020}-\u{e007f}])+$/u;
  return parts.every(part => /(?:\p{Extended_Pictographic}|\p{Regional_Indicator})/u.test(part) && pictographs.test(part)
    || /^[0-9#*]\ufe0f?\u20e3$/u.test(part)) ? parts.length : 0;
}
