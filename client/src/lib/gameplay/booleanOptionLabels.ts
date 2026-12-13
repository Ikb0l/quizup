/** The server shuffles each match. Translate the complete binary pair without
 * changing its order or translating a word inside a vocabulary question. */
export function localizeBooleanOptions(options: string[], language: string): string[] {
  if (options.length !== 2 || !/^uz(?:[-_]|$)/i.test(language)) return options;
  const first = options[0].trim().toLowerCase();
  const second = options[1].trim().toLowerCase();
  if (first === 'true' && second === 'false') return ['To‘g‘ri', 'Noto‘g‘ri'];
  if (first === 'false' && second === 'true') return ['Noto‘g‘ri', 'To‘g‘ri'];
  return options;
}
