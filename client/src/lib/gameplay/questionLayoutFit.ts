/** Measure glyphs, not their grid boxes: a shrinking grid box can hide text. */
export function questionLayoutIssues(root: ParentNode): string[] {
  const issues: string[] = [];
  const fits = (text: Element, slot: Element, inset = 0) => {
    const range = document.createRange();
    range.selectNodeContents(text);
    const glyphs = range.getBoundingClientRect();
    const box = slot.getBoundingClientRect();
    return glyphs.top >= box.top + inset - 1 && glyphs.bottom <= box.bottom - inset + 1
      && glyphs.left >= box.left + inset - 1 && glyphs.right <= box.right - inset + 1;
  };
  const copy = root.querySelector('.duel-question-copy');
  const heading = copy?.querySelector('h1');
  if (!copy || !heading) return ['Preview is not ready.'];
  if (!fits(heading, copy, 4)) issues.push('Shorten the question to fit the reading area.');
  const passage = copy.querySelector('.duel-passage');
  if (passage && (copy.scrollHeight > copy.clientHeight + 1 || !fits(passage, copy))) {
    issues.push('The reading passage does not fit this timed question.');
  }
  const answers = root.querySelector('.duel-answers');
  if (!answers) return [...issues, 'Preview is not ready.'];
  for (const [index, button] of [...answers.querySelectorAll('.duel-answer')].entries()) {
    const text = button.querySelector('.duel-answer__body > span:first-child');
    if (!text || !fits(text, button, 6)) issues.push(`Shorten answer ${index + 1} to fit its row.`);
    const box = button.getBoundingClientRect(), group = answers.getBoundingClientRect();
    if (box.top < group.top - 1 || box.bottom > group.bottom + 1 || box.bottom > innerHeight + 1) {
      issues.push('The answers do not fit on the preview phone.');
      break;
    }
  }
  return issues;
}
