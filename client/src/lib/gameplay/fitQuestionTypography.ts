/** Fit real glyphs within stable slots, with one shared size for all choices. */
export function fitQuestionTypography(root: HTMLElement) {
  if (!root.closest('.duel-live') || (!root.matches('[data-layout="fixed"]') && !root.closest('[data-layout="fixed"]'))) return;
  const fits = (text: Element, slot: HTMLElement, inset: number) => {
    const range = document.createRange();
    range.selectNodeContents(text);
    const glyphs = range.getBoundingClientRect();
    const box = slot.getBoundingClientRect();
    return glyphs.top >= box.top + inset - 1 && glyphs.bottom <= box.bottom - inset + 1
      && glyphs.left >= box.left + inset - 1 && glyphs.right <= box.right - inset + 1;
  };
  const fit = (target: HTMLElement, property: string, sample: Element, minimum: number, check: () => boolean, ceiling = Infinity) => {
    target.style.removeProperty(property);
    const preferred = parseFloat(getComputedStyle(sample).fontSize);
    const maximum = Math.max(minimum, Math.min(preferred, ceiling));
    if (maximum < preferred) target.style.setProperty(property, `${maximum}px`);
    if (check()) return;
    let low = minimum, high = maximum;
    target.style.setProperty(property, `${low}px`);
    // Oversized drafts remain readable and fail publication validation at this floor.
    if (check()) {
      while (high - low > .5) {
        const middle = (low + high) / 2;
        target.style.setProperty(property, `${middle}px`);
        if (check()) low = middle;
        else high = middle;
      }
    }
    target.style.setProperty(property, `${Math.floor(low * 2) / 2}px`);
  };
  const copy = root.querySelector<HTMLElement>('.duel-question-copy');
  const heading = copy?.querySelector('h1');
  if (copy && heading && copy.clientHeight) {
    fit(copy, '--fit-question-size', heading, 20, () => fits(heading, copy, 4));
  }
  const answers = root.matches('.duel-answers') ? root : root.querySelector<HTMLElement>('.duel-answers');
  const rows = [...(answers?.querySelectorAll<HTMLElement>('.duel-answer') || [])];
  const texts = rows.map(row => row.querySelector('.duel-answer__body > span:first-child'));
  if (answers && texts[0] && rows.every(row => row.clientHeight)) {
    const prompt = root.closest('.duel-question')?.querySelector('h1');
    const ceiling = prompt ? parseFloat(getComputedStyle(prompt).fontSize) - 2 : Infinity;
    fit(answers, '--fit-answer-size', texts[0], 16, () => rows.every((row, index) => !!texts[index] && fits(texts[index]!, row, 6)), ceiling);
  }
}
