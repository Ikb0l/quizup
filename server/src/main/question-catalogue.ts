import { decodeData } from './utils';
import { readQuestionImage } from './question-images';
import { parseQuestionCorrectIndex, validateQuestionOptions, validateQuestionText } from './question-content';
import { SelectionContext, selectFairQuestions } from './question-selection';

// Metadata can span the full bank; large passages/images never live in that
// catalogue. Content is shared within a runtime, bounded independently of games.
export var QUESTION_CATALOGUE = { topics: {} as {[category: string]: { revision: string; at: number; items: any[] }},
  content: {} as {[key: string]: { value: any; bytes: number; used: number }}, stats: { bytes: 0, clock: 0 } };
var MAX_CONTENT_BYTES = 8 * 1024 * 1024;
var MAX_CONTENT_ITEMS = 512;

export function decodePlayableQuestion(row: any): any {
  var options = row.options;
  if (Array.isArray(options) && options.length && typeof options[0] === 'number') options = JSON.parse(decodeData(new Uint8Array(options)));
  else if (typeof options === 'string') options = JSON.parse(options);
  validateQuestionText(row.question_text);
  validateQuestionOptions(options);
  var correct = parseQuestionCorrectIndex(row.correct_index);
  if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) throw new Error('Invalid answer index');
  return { id: row.id, category: row.category, difficulty: row.difficulty,
    questionText: row.question_text, options: options, correctIndex: correct,
    explanation: row.explanation || '', sourceReference: row.source_reference || '',
    questionType: row.question_type || 'mcq', passageText: row.passage_text || '', image: readQuestionImage(row.image),
    selectionKey: row.selection_key || '', familyKey: row.family_key || '',
    learningObjective: row.learning_objective || '', optionOrder: row.option_order || 'shuffle', revision: Number(row.revision || 1) };
}

export function invalidateQuestionCatalogue(category: string): void { delete QUESTION_CATALOGUE.topics[category]; }

// Authoritative games can retain their JavaScript environment for their entire
// lifetime. Once admission has copied the chosen questions, release the bank
// objects rather than pinning thousands of candidates in each live game.
export function releaseMatchQuestionCatalogue(category: string): void {
  invalidateQuestionCatalogue(category);
  Object.keys(QUESTION_CATALOGUE.content).forEach(function(key) {
    var item = QUESTION_CATALOGUE.content[key];
    if (item.value.category !== category) return;
    QUESTION_CATALOGUE.stats.bytes -= item.bytes;
    delete QUESTION_CATALOGUE.content[key];
  });
}

export function selectCatalogueQuestions(category: string, count: number, nk: nkruntime.Nakama,
  logger: nkruntime.Logger, context: SelectionContext): any[] {
  // Repeat once if publication changed between metadata selection and content
  // loading. Never mix revisions or silently start a short game.
  for (var attempt = 0; attempt < 2; attempt++) {
    var revisionRows = nk.sqlQuery('SELECT revision FROM question_bank_revisions WHERE category=$1', [category]);
    var revision = Array.isArray(revisionRows) && revisionRows.length ? String(revisionRows[0].revision) : '0';
    var catalogue = QUESTION_CATALOGUE.topics[category];
    if (!catalogue || catalogue.revision !== revision || Date.now() - catalogue.at > 60000) {
      var rows = nk.sqlQuery(`SELECT id,difficulty,selection_key,family_key,revision FROM public_question_catalogue(ARRAY[$1]::text[]) ORDER BY id`, [category]);
      catalogue = { revision: revision, at: Date.now(), items: (Array.isArray(rows) ? rows : []).map(function(row: any) {
        return { id: row.id, difficulty: row.difficulty, selectionKey: row.selection_key,
          familyKey: row.family_key || '', revision: Number(row.revision || 1) };
      }) };
      QUESTION_CATALOGUE.topics[category] = catalogue;
      var topics = Object.keys(QUESTION_CATALOGUE.topics).sort(function(a, b) { return QUESTION_CATALOGUE.topics[a].at - QUESTION_CATALOGUE.topics[b].at; });
      while (topics.length > 12) delete QUESTION_CATALOGUE.topics[topics.shift()!];
    }
    var chosen = selectFairQuestions(catalogue.items, count, nk, context);
    if (context.diagnostics) context.diagnostics.bankRevision = revision;
    if (chosen.length !== count) return [];
    var missing = chosen.filter(function(q) { return !QUESTION_CATALOGUE.content[q.id + ':' + q.revision]; });
    var loaded: {[id: string]: any} = {};
    if (missing.length) {
      var content = nk.sqlQuery(`SELECT id,category,difficulty,question_text,options,correct_index,explanation,
        source_reference,question_type,passage_text,image::text AS image,selection_key,family_key,
        learning_objective,option_order,revision FROM public_question_catalogue(ARRAY[$2]::text[],$1::uuid[])`,
        [missing.map(function(q) { return q.id; }), category]);
      (Array.isArray(content) ? content : []).forEach(function(row: any) {
        try { loaded[row.id] = decodePlayableQuestion(row); }
        catch (_) { logger.warn('Invalid published question ' + row.id); }
      });
    }
    var changed = false;
    var result = chosen.map(function(q) {
      var key = q.id + ':' + q.revision, cached = QUESTION_CATALOGUE.content[key];
      if (cached) { cached.used = ++QUESTION_CATALOGUE.stats.clock; return cached.value; }
      var value = loaded[q.id];
      if (!value || value.revision !== q.revision || value.selectionKey !== q.selectionKey) { changed = true; return null; }
      var bytes = JSON.stringify(value).length * 2;
      QUESTION_CATALOGUE.content[key] = { value: value, bytes: bytes, used: ++QUESTION_CATALOGUE.stats.clock };
      QUESTION_CATALOGUE.stats.bytes += bytes;
      return value;
    });
    var keys = Object.keys(QUESTION_CATALOGUE.content).sort(function(a, b) { return QUESTION_CATALOGUE.content[a].used - QUESTION_CATALOGUE.content[b].used; });
    while (keys.length > MAX_CONTENT_ITEMS || QUESTION_CATALOGUE.stats.bytes > MAX_CONTENT_BYTES) {
      var victim = keys.shift(); if (!victim) break;
      QUESTION_CATALOGUE.stats.bytes -= QUESTION_CATALOGUE.content[victim].bytes; delete QUESTION_CATALOGUE.content[victim];
    }
    // Cache hits need the same publication fence as cache misses.
    var after = nk.sqlQuery('SELECT revision FROM question_bank_revisions WHERE category=$1', [category]);
    var finalRevision = Array.isArray(after) && after.length ? String(after[0].revision) : '0';
    if (!changed && finalRevision === revision) {
      // Recheck cached selections against current privacy, including a reserved
      // copy published in another topic since this catalogue was loaded.
      var permitted = nk.sqlQuery('SELECT id FROM reserve_public_questions($1::uuid[])', [chosen.map(function(q) { return q.id; })]);
      if (Array.isArray(permitted) && permitted.length === chosen.length) return result;
    }
    invalidateQuestionCatalogue(category);
  }
  throw new Error('Question bank changed during selection; retry match creation');
}
