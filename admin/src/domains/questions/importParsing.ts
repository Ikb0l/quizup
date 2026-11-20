import { OperatorFeedback } from '../../lib/errors';

export type RawRow = Record<string, unknown>;
export type FieldMapping = Record<string, string>;
export const IMPORT_FIELDS = [
  'questionText',
  'category',
  'difficulty',
  'questionType',
  'options',
  'option1',
  'option2',
  'option3',
  'option4',
  'option5',
  'option6',
  'correctIndex',
  'explanation',
  'passageText',
  'sourceReference',
  'image',
  'imageAlt',
  'isActive',
  'familyKey',
  'learningObjective',
  'optionOrder',
] as const;

// RFC-style quoted CSV, including escaped quotes and multiline cells.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
        closed = true;
      } else cell += c;
      continue;
    }
    if (c === '"' && !cell && !closed) {
      quoted = true;
      continue;
    }
    if (c === ',') {
      row.push(cell);
      cell = '';
      closed = false;
      continue;
    }
    if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = '';
      closed = false;
      continue;
    }
    if (closed && c.trim())
      throw new OperatorFeedback('Remove the extra text after the closing quote in the CSV cell.');
    if (c === '"') throw new OperatorFeedback('Enclose CSV cells that contain quotation marks in double quotes.');
    if (!closed) cell += c;
  }
  if (quoted) throw new OperatorFeedback('Add the missing closing quote in the CSV file.');
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}
export function rowsFromSheet(sheet: unknown[][]): RawRow[] {
  const headers = (sheet[0] || []).map((v) => String(v ?? '').trim());
  if (
    !headers.length ||
    headers.some((v) => !v) ||
    new Set(headers).size !== headers.length
  )
    throw new OperatorFeedback('Give each column a unique, non-empty header.');
  return sheet
    .slice(1)
    .filter((row) => row.some((v) => v !== null && v !== undefined && v !== ''))
    .map((row) =>
      Object.fromEntries(headers.map((key, i) => [key, row[i] ?? '']))
    );
}
export function inferMapping(row: RawRow): FieldMapping {
  const mapping: FieldMapping = {};
  for (const field of IMPORT_FIELDS) {
    const key = Object.keys(row).find(
      (k) => k.replace(/[_\s-]/g, '').toLowerCase() === field.toLowerCase()
    );
    if (key) mapping[field] = key;
  }
  return mapping;
}
export function mapImportRow(
  row: RawRow,
  mapping: FieldMapping,
  defaultCategory: string,
  answerMode: string
): RawRow {
  const q: RawRow = {};
  for (const field of IMPORT_FIELDS)
    if (mapping[field]) q[field] = row[mapping[field]];
  q.category = String(q.category || defaultCategory).trim();
  q.questionType = q.questionType || 'mcq';
  q.difficulty = q.difficulty || 'medium';
  if (!q.options) {
    const slots = [1, 2, 3, 4, 5, 6].map((i) => q['option' + i]);
    const present = slots.map((value, index) => ({ value, index }))
      .filter(({ value }) => value !== undefined && value !== null && String(value).trim() !== '');
    q.options = present.map(({ value }) => value);
    if (present.length && answerMode !== 'text' && q.correctIndex !== undefined) {
      const originalIndex = Number(q.correctIndex) - (answerMode === 'one' ? 1 : 0);
      // A missing answer slot must fail server validation, never select another option.
      q.correctIndex = present.findIndex(({ index }) => index === originalIndex);
    }
  }
  if (typeof q.options === 'string') {
    try {
      q.options = JSON.parse(q.options);
    } catch {
      /* Server reports the row error. */
    }
  }
  if (
    Array.isArray(q.options) &&
    q.options.length === 0 &&
    (q.questionType === 'true_false' ||
      q.questionType === 'true_false_not_given')
  )
    delete q.options;
  if (answerMode === 'text' && Array.isArray(q.options))
    q.correctIndex = q.options.findIndex(
      (v) => String(v).trim() === String(q.correctIndex).trim()
    );
  else if (answerMode === 'one' && (!Array.isArray(q.options) || q.options.length === 0 || mapping.options))
    q.correctIndex = Number(q.correctIndex) - 1;
  if (row.isActive !== undefined && !mapping.isActive)
    q.isActive = row.isActive;
  if (
    typeof q.isActive === 'string' &&
    /^(true|false)$/i.test(q.isActive.trim())
  )
    q.isActive = q.isActive.trim().toLowerCase() === 'true';
  return q;
}
