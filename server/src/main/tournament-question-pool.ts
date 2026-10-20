import { decodePlayableQuestion } from './question-catalogue';
import { selectQuestionsFromList } from './match-helpers';
import type { SelectionContext } from './question-selection';

/** Select from the full bank's metadata, then hydrate only one game's reserve. */
export function loadTournamentQuestionPool(nk: nkruntime.Nakama, logger: nkruntime.Logger, input: {
  tournamentId: string; matchId: string; category: string; poolIds: string[];
  frozen: boolean; operations: boolean; needed: number; excludedIds: string[];
  recentIds: string[]; selection?: SelectionContext;
}): any[] {
  var result = input.frozen ? nk.sqlQuery(`SELECT question_id AS id, category,
    content->>'difficulty' AS difficulty,
    coalesce(nullif(content->>'selection_key',''),question_selection_key(content)) AS "selectionKey",
    content->>'family_key' AS "familyKey"
    FROM tournament_question_snapshots WHERE tournament_id=$1 AND category=$2 ORDER BY question_id`,
    [input.tournamentId,input.category]) : nk.sqlQuery(`SELECT id,category,difficulty,selection_key AS "selectionKey",family_key AS "familyKey"
    FROM questions WHERE is_active AND selection_valid AND category=$1 AND id=ANY($2::uuid[]) ORDER BY id`,
    [input.category,input.poolIds]);
  var metadata: any[] = Array.isArray(result) ? result : [];
  var excludedIds: {[id: string]: boolean} = {}, excludedContent: {[key: string]: boolean} = {};
  input.excludedIds.forEach(function(id) { excludedIds[id] = true; });
  metadata.forEach(function(q) { if (excludedIds[q.id] && q.selectionKey) excludedContent[q.selectionKey] = true; });
  if (input.operations) {
    var unusedResult = nk.sqlQuery('SELECT tournament_operations_unused_questions($1::uuid)::text ids', [input.matchId]);
    var unused = Array.isArray(unusedResult) && unusedResult.length ? JSON.parse(String(unusedResult[0].ids)) : [];
    var unusedIds: {[id: string]: boolean} = {};
    unused.forEach(function(id: string) { unusedIds[id] = true; });
    metadata = metadata.filter(function(q) { return unusedIds[q.id] === true; });
  }
  metadata = metadata.filter(function(q) { return !excludedIds[q.id] && !excludedContent[q.selectionKey]; });
  var chosen = selectQuestionsFromList(input.category, metadata, nk, logger, input.recentIds,
    input.needed, false, input.selection);
  if (chosen.length !== input.needed) throw new Error('Not enough unique tournament questions');
  var ids = chosen.map(function(q) { return q.id; });
  var content = input.frozen ? nk.sqlQuery(`SELECT (jsonb_populate_record(NULL::questions,
    content || jsonb_build_object('selection_key',coalesce(nullif(content->>'selection_key',''),question_selection_key(content))))).*
    FROM tournament_question_snapshots WHERE tournament_id=$1 AND category=$2 AND question_id=ANY($3::uuid[])`,
    [input.tournamentId,input.category,ids]) : nk.sqlQuery(`SELECT * FROM questions
    WHERE is_active AND selection_valid AND category=$1 AND id=ANY($2::uuid[])`, [input.category,ids]);
  var byId: {[id: string]: any} = {};
  (Array.isArray(content) ? content : []).forEach(function(row) { byId[row.id] = decodePlayableQuestion(row); });
  return chosen.map(function(meta) {
    var question = byId[meta.id];
    if (!question || question.selectionKey !== meta.selectionKey) throw new Error('Tournament question bank changed during selection');
    return question;
  });
}
