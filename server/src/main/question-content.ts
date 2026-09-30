// Shared structural checks for authored/imported content. These cannot verify facts.
export function normalizeQuestionSelectionMetadata(raw: any): { familyKey: string; learningObjective: string; optionOrder: string } {
  var family = raw.familyKey !== undefined ? raw.familyKey : raw.family_key;
  var objective = raw.learningObjective !== undefined ? raw.learningObjective : raw.learning_objective;
  var order = raw.optionOrder !== undefined ? raw.optionOrder : raw.option_order;
  if (family !== undefined && (typeof family !== 'string' || family.trim().length > 120)) throw new Error('Question family must be at most 120 characters');
  if (objective !== undefined && (typeof objective !== 'string' || objective.trim().length > 300)) throw new Error('Learning objective must be at most 300 characters');
  if (order !== undefined && order !== 'shuffle' && order !== 'fixed') throw new Error('Answer order must be shuffle or fixed');
  return { familyKey: (family || '').trim(), learningObjective: (objective || '').trim(), optionOrder: order || 'shuffle' };
}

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

// A numeric answer index is meaningful only relative to its supplied options.
export function canonicalQuestionOptions(type: string, supplied: any): any {
  var canonical = type === 'true_false' ? ['True', 'False']
    : type === 'true_false_not_given' ? ['True', 'False', 'Not Given'] : null;
  if (!canonical) return supplied;
  if (supplied !== undefined && supplied !== null) {
    var options = supplied;
    if (typeof options === 'string') {
      try { options = JSON.parse(options); } catch (_) { throw new Error('Invalid options JSON'); }
    }
    // IELTS yes/no/not-given content uses the same three-option mechanics.
    if (type === 'true_false_not_given' && Array.isArray(options) && String(options[0]).trim().toLowerCase() === 'yes') canonical = ['Yes', 'No', 'Not Given'];
    if (!Array.isArray(options) || options.length !== canonical.length || options.some(function(option: any, index: number) {
      return typeof option !== 'string' || option.trim().toLowerCase() !== canonical![index].toLowerCase();
    })) throw new Error('Options must follow ' + canonical.join(', ') + ' order. Correct the answer mapping before importing.');
  }
  return canonical;
}
