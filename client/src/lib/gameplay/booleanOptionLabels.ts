/** Translate display labels while retaining the canonical answer order. */
export function localizeBooleanOptions(options: string[], language: string): string[] {
  const isCanonicalPair = options.length === 2
    && options[0].trim().toLowerCase() === 'true'
    && options[1].trim().toLowerCase() === 'false';
  if (!language.toLowerCase().startsWith('uz') || !isCanonicalPair) return options;
  return ['To‘g‘ri', 'Noto‘g‘ri'];
}
