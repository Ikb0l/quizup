#!/usr/bin/env node
/** Read-only audit of question JSON exports and IELTS seed files. No DB connection. */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = ['mcq', 'true_false', 'true_false_not_given', 'heading_match'];
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const text = value => typeof value === 'string' ? value : '';
const present = value => text(value).trim().length > 0;
// Retain punctuation: stripping it would conflate C++ with C, or 1.2 with 12.
export const normalizeText = value => text(value).normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase();
export const visibleText = value => text(value).replace(/\s+/gu, ' ').trim();
const placeholderExplanation = value => /^(?:no explanation(?: provided| available)?|none|n\/?a|not available|tbd|todo|-)\.?$/i.test(visibleText(value));
const draftingNotes = value => /\bwait,? let['’]s|\bactually,? ['’]?is going to|\blet['’]s provide a better|\bif we adapt\b/i.test(text(value));
const pick = (row, snake, camel) => row[snake] ?? row[camel];

function seedCategory(row) {
  if (row.question_type === 'true_false_not_given') {
    return row.metadata?.variant === 'yes_no_not_given' ? 'ielts_ynng' : 'ielts_tfng';
  }
  return { mcq: 'ielts_mcq', heading_match: 'ielts_headings' }[row.question_type];
}

/** Accept a raw array or {questions:[...], categories?:[{category_key,is_active}]}. */
export function loadQuestions(inputPaths) {
  const questions = [];
  const sources = [];
  let categories;
  for (const input of inputPaths) {
    const absolute = path.resolve(input);
    const files = fs.statSync(absolute).isDirectory()
      ? fs.readdirSync(absolute).filter(file => file.endsWith('.json')).sort(compare).map(file => path.join(absolute, file))
      : [absolute];
    for (const file of files) {
      const document = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rows = Array.isArray(document) ? document : document.questions;
      if (!Array.isArray(rows)) throw new Error(`${file}: expected an array or {questions: [...]}`);
      const source = path.relative(ROOT, file).split(path.sep).join('/');
      const isIeltsSeed = path.basename(file).startsWith('ielts-');
      const importedCategory = isIeltsSeed ? seedCategory(rows[0] || {}) : undefined;
      rows.forEach((row, index) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          questions.push({ _audit: { source, index: index + 1, invalidRow: true } });
          return;
        }
        const inferred = isIeltsSeed ? seedCategory(row) : undefined;
        questions.push({
          ...row,
          category: row.category ?? importedCategory,
          _audit: {
            source, index: index + 1,
            categoryInferred: row.category == null && importedCategory != null,
            seedCategoryMismatch: inferred != null && importedCategory !== inferred,
          },
        });
      });
      if (!Array.isArray(document) && document.categories !== undefined) {
        if (!Array.isArray(document.categories)) throw new Error(`${file}: categories must be an array`);
        categories = [...(categories || []), ...document.categories];
      }
      sources.push({ source, count: rows.length });
    }
  }
  return { questions, sources, categories };
}

function normalizedQuestion(row, index) {
  let options = row.options;
  if (typeof options === 'string') {
    try { options = JSON.parse(options); } catch { /* Retain invalid string for validation. */ }
  }
  return {
    id: present(row.id) ? row.id : `${row._audit?.source || 'input'}#${row._audit?.index || index + 1}`,
    category: row.category,
    difficulty: row.difficulty,
    type: pick(row, 'question_type', 'questionType') ?? 'mcq',
    prompt: pick(row, 'question_text', 'questionText'),
    passage: pick(row, 'passage_text', 'passageText'),
    correctIndex: pick(row, 'correct_index', 'correctIndex'),
    explanation: row.explanation,
    source: pick(row, 'source_reference', 'sourceReference'),
    active: pick(row, 'is_active', 'isActive') ?? true,
    metadata: row.metadata,
    language: row.language ?? '',
    options,
    audit: row._audit,
  };
}

/** Structural validity and editorial signals; never claims factual answer validation. */
export function auditQuestions(rows, { categories, sources = [], includeInactive = false } = {}) {
  if (!Array.isArray(rows)) throw new TypeError('questions must be an array');
  const issues = [];
  const normalized = rows.map((row, index) => normalizedQuestion(
    row && typeof row === 'object' && !Array.isArray(row) ? row : { _audit: { invalidRow: true } }, index,
  ));
  const selected = normalized.filter(q => includeInactive || q.active !== false);
  const stats = new Map();
  const duplicateBuckets = new Map();
  const paragraphBuckets = new Map();
  const categoryMap = categories ? new Map(categories.map(c => [typeof c === 'string' ? c : c.category_key ?? c.id, c])) : undefined;
  const add = (q, severity, code, detail) => issues.push({ id: q.id, category: text(q.category), severity, code, detail });
  for (const q of selected) {
    if (q.audit?.invalidRow) add(q, 'error', 'invalid_row', 'Question must be an object.');
    if (!present(q.category)) add(q, 'error', 'missing_category', 'Category is required; no seed-specific inference is available.');
    else if (categoryMap && !categoryMap.has(q.category)) add(q, 'error', 'unknown_category', 'Category does not exist in the supplied category catalogue.');
    else if (categoryMap?.get(q.category)?.is_active === false && q.active === true) add(q, 'warning', 'inactive_category', 'Active question belongs to an inactive category.');
    if (!DIFFICULTIES.includes(q.difficulty)) add(q, 'error', 'invalid_difficulty', 'Expected easy, medium, or hard.');
    if (!TYPES.includes(q.type)) add(q, 'error', 'invalid_question_type', 'Unsupported question type.');
    if (typeof q.active !== 'boolean') add(q, 'error', 'invalid_active_flag', 'is_active must be a boolean when provided.');
    if (!present(q.prompt)) add(q, 'error', 'missing_prompt', 'Question text must be a non-empty string.');
    const validOptions = Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 6
      && q.options.every(present);
    if (!validOptions) add(q, 'error', 'invalid_options', 'Options must contain 2–6 non-empty strings.');
    if (Array.isArray(q.options) && new Set(q.options.map(visibleText)).size !== q.options.length) {
      add(q, 'error', 'duplicate_options', 'Two or more options have the same visible text after whitespace normalization.');
    } else if (validOptions && new Set(q.options.map(normalizeText)).size !== q.options.length) {
      add(q, 'warning', 'similar_option_text', 'Options differ only by case or Unicode compatibility forms; this can be intentional and needs review.');
    }
    const validIndex = Number.isInteger(q.correctIndex) && Array.isArray(q.options)
      && q.correctIndex >= 0 && q.correctIndex < q.options.length;
    if (!validIndex) add(q, 'error', 'invalid_correct_index', 'Correct index must be an integer within the options array; strings are not coerced.');
    if (validOptions && ['true_false', 'true_false_not_given'].includes(q.type)) {
      const labels = q.options.map(normalizeText).join('|');
      const allowed = q.type === 'true_false' ? ['true|false'] : ['true|false|not given', 'yes|no|not given'];
      if (!allowed.includes(labels)) add(q, 'error', 'invalid_boolean_options', 'Boolean labels or their order do not match the supported answer mapping.');
    }
    const requiresPassage = ['true_false_not_given', 'heading_match'].includes(q.type) || text(q.category).startsWith('ielts_');
    if (requiresPassage && !present(q.passage)) add(q, 'error', 'missing_passage', 'This reading question needs passage text to be answerable.');
    if (!present(q.explanation)) add(q, 'warning', 'missing_explanation', 'No answer explanation.');
    else if (placeholderExplanation(q.explanation)) add(q, 'warning', 'placeholder_explanation', 'Explanation contains a placeholder instead of supporting reasoning.');
    else if (draftingNotes(q.explanation)) add(q, 'warning', 'drafting_notes_in_explanation', 'Explanation appears to contain unresolved authoring notes.');
    else if (/\bchoose the correct heading\b|\bdo the following statements agree\b|^the correct heading is [ivxlcdm]+\.?$/i.test(q.explanation)) {
      add(q, 'warning', 'instruction_only_explanation', 'Explanation appears to repeat instructions or an answer label; review the reasoning.');
    }
    if (!present(q.source)) add(q, 'warning', 'missing_source_reference', 'No reference for editorial verification.');
    if (q.audit?.seedCategoryMismatch) add(q, 'warning', 'mixed_seed_category', 'IELTS seeder uses the first row to assign this whole file; this row maps to a different category.');
    if (q.metadata && Object.hasOwn(q.metadata, 'correct_answers')) {
      const expected = q.metadata.correct_answers;
      if (!Array.isArray(expected) || expected.length !== 1 || !present(expected[0])) {
        add(q, 'warning', 'missing_or_multiple_source_answers', 'Source metadata does not contain exactly one answer; inspect any fallback mapping.');
      } else if (validIndex && validOptions && ['true_false', 'true_false_not_given'].includes(q.type)) {
        const normalizeAnswer = value => normalizeText(value).replaceAll('_', ' ');
        if (normalizeAnswer(expected[0]) !== normalizeAnswer(q.options[q.correctIndex])) {
          add(q, 'error', 'source_answer_mismatch', 'Stored answer differs from the unambiguous boolean answer in source metadata.');
        }
      }
    }
    const category = present(q.category) ? q.category : '(missing)';
    if (!stats.has(category)) stats.set(category, { category, count: 0, easy: 0, medium: 0, hard: 0, invalidDifficulty: 0, explanations: 0, sourceReferences: 0, passages: 0, types: {} });
    const stat = stats.get(category);
    stat.count++;
    stat[DIFFICULTIES.includes(q.difficulty) ? q.difficulty : 'invalidDifficulty']++;
    stat.explanations += Number(present(q.explanation));
    stat.sourceReferences += Number(present(q.source));
    stat.passages += Number(present(q.passage));
    stat.types[q.type] = (stat.types[q.type] || 0) + 1;
    if (validOptions && validIndex && present(q.prompt)) {
      // Include passage and language so repeated reading instructions in different
      // contexts remain distinct. Compare answer TEXT after option reordering.
      const key = JSON.stringify([q.type, q.language, visibleText(q.prompt), visibleText(q.passage), q.options.map(visibleText).sort(compare)]);
      if (!duplicateBuckets.has(key)) duplicateBuckets.set(key, []);
      duplicateBuckets.get(key).push(q);
    }
    if (q.type === 'heading_match' && present(q.passage) && present(q.source)) {
      const key = JSON.stringify([normalizeText(q.source), normalizeText(q.passage)]);
      if (!paragraphBuckets.has(key)) paragraphBuckets.set(key, []);
      paragraphBuckets.get(key).push(q);
    }
  }
  const duplicateGroups = [];
  for (const group of duplicateBuckets.values()) {
    if (group.length < 2) continue;
    const answers = [...new Set(group.map(q => visibleText(q.options[q.correctIndex])))].sort(compare);
    const conflicting = answers.length > 1;
    duplicateGroups.push({
      kind: conflicting ? 'conflicting_answers' : 'duplicate_question',
      ids: group.map(q => q.id).sort(compare),
      categories: [...new Set(group.map(q => q.category))].sort(compare),
      answers,
      activeCount: group.filter(q => q.active === true).length,
    });
    for (const q of group) add(q, conflicting ? 'error' : 'warning', conflicting ? 'conflicting_answers' : 'duplicate_question', conflicting
      ? 'Same type, language, prompt, passage, and option set has different stored answers; editorial review required.'
      : 'Same normalized type, language, prompt, passage, option set, and answer; review before removing anything.');
  }
  for (const group of paragraphBuckets.values()) {
    if (new Set(group.map(q => normalizeText(q.prompt))).size < 2) continue;
    // A shared full passage can be correct. Short repeated excerpts are only a review signal.
    if (group[0].passage.length >= 2500) continue;
    for (const q of group) add(q, 'warning', 'shared_short_heading_excerpt', 'Different heading prompts share the same short passage excerpt and source; verify that each requested paragraph is present.');
  }
  if (categoryMap) {
    for (const [id, category] of categoryMap) {
      if (category?.is_active !== false && !stats.has(id)) stats.set(id, { category: id, count: 0, easy: 0, medium: 0, hard: 0, invalidDifficulty: 0, explanations: 0, sourceReferences: 0, passages: 0, types: {} });
    }
  }
  const distribution = [...stats.values()].sort((a, b) => compare(a.category, b.category));
  const coverageGaps = distribution.flatMap(s => DIFFICULTIES.filter(d => s[d] === 0).map(difficulty => ({ category: s.category, difficulty })));
  const issueCounts = {};
  issues.sort((a, b) => compare(a.id, b.id) || compare(a.code, b.code));
  for (const issue of issues) issueCounts[issue.code] = (issueCounts[issue.code] || 0) + 1;
  const invalidIds = new Set(issues.filter(i => i.severity === 'error').map(i => i.id));
  return {
    schemaVersion: 1,
    scope: includeInactive ? 'all questions' : 'active questions (missing active flag treated as active)',
    limitations: [
      'This audit does not verify factual correctness, explanation quality, reading-context sufficiency, or empirical difficulty.',
      'Duplicates are candidates for editorial review; matching preserves case, punctuation, Unicode forms, passage and language, and does not detect semantic paraphrases.',
      'Difficulty gaps describe inventory, not a requirement for equal counts. Source references are presence checks only.',
      'Boolean source-answer checks require retained seed metadata; letter/roman-numeral answer keys need the original option mapping.',
    ],
    sources,
    totals: { input: rows.length, audited: selected.length, inactiveExcluded: normalized.filter(q => q.active === false).length * Number(!includeInactive), questionsWithErrors: invalidIds.size, errors: issues.filter(i => i.severity === 'error').length, warnings: issues.filter(i => i.severity === 'warning').length },
    issueCounts,
    distribution,
    coverageGaps,
    duplicateGroups: duplicateGroups.sort((a, b) => compare(a.ids[0], b.ids[0])),
    issues,
  };
}

/** Fingerprint every exported field; _audit is loader provenance, not stored content. */
export function questionFingerprint(row) {
  const canonical = value => Array.isArray(value) ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort(compare).map(key => [key, canonical(value[key])]))
      : value;
  const { _audit, ...content } = row;
  return createHash('sha256').update(JSON.stringify(canonical(content))).digest('hex');
}

/** Produce a reviewable proposal only. Applying it requires a separate caller. */
export function buildRemediationPlan(rows, options = {}) {
  const byId = new Map();
  for (const row of rows) {
    if (!present(row?.id) || byId.has(row.id)) throw new Error('Remediation plans require an explicit unique id on every input row.');
    byId.set(row.id, row);
  }
  const report = auditQuestions(rows, { ...options, includeInactive: false });
  const quarantine = new Map();
  for (const issue of report.issues) {
    if (!['duplicate_options', 'conflicting_answers'].includes(issue.code)) continue;
    if (!quarantine.has(issue.id)) quarantine.set(issue.id, []);
    quarantine.get(issue.id).push(issue.code);
  }
  const action = (id, reason, extra = {}) => ({
    id, action: 'deactivate', category: byId.get(id).category,
    reason, expectedFingerprint: questionFingerprint(byId.get(id)), ...extra,
  });
  const actions = [...quarantine].map(([id, reasons]) => action(id, 'editorial_quarantine', { findings: reasons.sort(compare) }));
  const keeperScore = row => Number(present(row.explanation) && !placeholderExplanation(row.explanation)
    && !draftingNotes(row.explanation) && !/\bchoose the correct heading\b/i.test(row.explanation));
  const shown = row => Number.isFinite(Number(row.times_shown)) ? Number(row.times_shown) : 0;
  for (const group of report.duplicateGroups) {
    if (group.kind !== 'duplicate_question') continue;
    const byCategory = new Map();
    for (const id of group.ids) {
      if (quarantine.has(id)) continue;
      const category = byId.get(id).category;
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category).push(byId.get(id));
    }
    for (const candidates of byCategory.values()) {
      if (candidates.length < 2) continue;
      candidates.sort((a, b) => keeperScore(b) - keeperScore(a) || shown(b) - shown(a) || compare(a.id, b.id));
      const [keeper, ...duplicates] = candidates;
      for (const duplicate of duplicates) actions.push(action(duplicate.id, 'exact_duplicate_within_category', {
        retainedId: keeper.id,
        expectedRetainedFingerprint: questionFingerprint(keeper),
        difficultyLabelsDiffer: duplicate.difficulty !== keeper.difficulty,
      }));
    }
  }
  actions.sort((a, b) => compare(a.id, b.id));
  return {
    schemaVersion: 1,
    kind: 'question-remediation-proposal',
    applied: false,
    scope: 'Active questions in supplied snapshot; no database access or writes.',
    policy: [
      'Quarantine identical visible options and exact-context answer conflicts; preserve all rows and history.',
      'Deduplicate only within the same category, type, language, visible prompt, passage, unordered options and selected answer text.',
      'Keep a non-placeholder explanation without recognized drafting notes first, then most times shown, then lexically smallest ID.',
      'Before changing anything, verify every row fingerprint and every retained-row fingerprint against the same export column set inside the write transaction.',
      'Review difficulty-label differences and post-change pool sizes. This proposal is not factual answer approval or permission to change production.',
    ],
    totals: {
      input: rows.length, active: report.totals.audited, quarantine: quarantine.size,
      duplicateDeactivations: actions.filter(a => a.reason === 'exact_duplicate_within_category').length,
      plannedDeactivations: actions.length,
      remainingActive: report.totals.audited - actions.length,
    },
    actions,
  };
}

export function renderMarkdown(report) {
  const escape = value => String(value).replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');
  const lines = [
    '# Question quality audit', '', `Scope: ${report.scope}.`, '',
    `Input: **${report.totals.input}**; audited: **${report.totals.audited}**; questions with errors: **${report.totals.questionsWithErrors}**; warnings: **${report.totals.warnings}**.`, '',
    '## Inventory', '', '| Category | Total | Easy | Medium | Hard | Explanation present | Source present | Passage present |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.distribution.map(s => `| ${escape(s.category)} | ${s.count} | ${s.easy} | ${s.medium} | ${s.hard} | ${s.explanations} | ${s.sourceReferences} | ${s.passages} |`), '',
    '## Findings', '', '| Finding | Count |', '| --- | ---: |',
    ...Object.entries(report.issueCounts).sort(([a], [b]) => compare(a, b)).map(([code, count]) => `| ${code} | ${count} |`), '',
    '## Limits', '', ...report.limitations.map(limit => `- ${limit}`), '',
    'Use --format json for every affected question ID and duplicate group. No questions were modified.', '',
  ];
  return lines.join('\n');
}

export function main(args = process.argv.slice(2)) {
  const paths = [];
  let format = 'markdown';
  let includeInactive = false;
  let strict = false;
  let plan = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/audit-questions.mjs [JSON file or directory ...] [--format json|markdown] [--include-inactive] [--strict] [--plan]\nDefaults to server/seeds. Read-only: reads local JSON and writes stdout. --strict exits 1 on errors; editorial warnings do not fail it. --plan emits a JSON deactivation proposal for exports with persistent IDs; it never applies changes.');
      return 0;
    }
    if (arg === '--format') format = args[++index];
    else if (arg === '--include-inactive') includeInactive = true;
    else if (arg === '--strict') strict = true;
    else if (arg === '--plan') plan = true;
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else paths.push(arg);
  }
  if (!['json', 'markdown'].includes(format)) throw new Error('--format must be json or markdown');
  const input = loadQuestions(paths.length ? paths : [path.join(ROOT, 'server/seeds')]);
  const report = auditQuestions(input.questions, { ...input, includeInactive });
  console.log(plan ? JSON.stringify(buildRemediationPlan(input.questions, input), null, 2)
    : format === 'json' ? JSON.stringify(report, null, 2) : renderMarkdown(report));
  return strict && report.totals.errors > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(); }
  catch (error) { console.error(`Question audit failed: ${error.message}`); process.exitCode = 2; }
}
