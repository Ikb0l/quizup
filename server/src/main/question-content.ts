// Shared structural checks for authored/imported content. These cannot verify facts.
export function validateQuestionText(value: any): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Question text required');
  return value.trim();
}

export function validateQuestionOptions(options: any): void {
  if (!Array.isArray(options) || options.length < 2 || options.length > 6) {
    throw new Error('Options must be an array of 2 to 6 items');
  }
  var visible: string[] = [];
  for (var i = 0; i < options.length; i++) {
    if (typeof options[i] !== 'string' || !options[i].trim()) {
      throw new Error('All options must be non-empty strings');
    }
    // Preserve case: capitalization can be the subject of an English question.
    var text = options[i].trim().replace(/\s+/g, ' ');
    if (visible.indexOf(text) !== -1) throw new Error('Answer options must be distinct');
    visible.push(text);
  }
}

export function parseQuestionCorrectIndex(value: any): number {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim());
  return typeof value === 'number' && Number.isInteger(value) ? value : NaN;
}

export function readQuestionPassage(question: any): string {
  var value = question.passageText !== undefined ? question.passageText : question.passage_text;
  if (value == null) return '';
  if (typeof value !== 'string') throw new Error('Passage text must be a string');
  return value;
}
