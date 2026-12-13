const nameGraphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Initials must keep accented letters, flags and joined emoji intact. */
export function getPlayerInitials(name: string): string {
  return name.trim().split(/[\s_]+/).filter(Boolean).slice(0, 2)
    .map(word => nameGraphemes.segment(word).containing(0)?.segment || '')
    .join('').toLocaleUpperCase() || '?';
}

/** Generated login suffixes are not useful profile captions. Keep explicitly chosen matching names. */
export function getPlayerHandle(username: string | undefined, displayName: string): string | null {
  if (!username || (/_[0-9]{5,20}$/.test(username) && username !== displayName)) return null;
  return username;
}

/** Include the prefix only for a handle that is safe to display. */
export function playerHandleLabel(username: string | undefined, displayName: string): string {
  const handle = getPlayerHandle(username, displayName);
  return handle ? '@' + handle : '';
}

/** Let a copied @handle work in the same fields as a bare username. */
export function playerSearchTerm(value: string): string {
  return value.trim().replace(/^@/, '').toLocaleLowerCase();
}
