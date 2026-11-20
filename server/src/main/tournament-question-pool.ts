import { decodePlayableQuestion } from './question-catalogue';
import { selectQuestionsFromList } from './match-helpers';
import type { SelectionContext } from './question-selection';

/** Select from the full bank's metadata, then hydrate only one game's reserve. */
export function loadTournamentQuestionPool(nk: nkruntime.Nakama, logger: nkruntime.Logger, input: {
  tournamentId: string; matchId: string; category: string; poolIds: string[];
  frozen: boolean; operations: boolean; needed: number; excludedIds: string[];
  recentIds: string[]; selection?: SelectionContext; startToken?: string;
}): any[] {
  if (input.operations && !input.frozen) throw new Error('Tournament operations require frozen questions');
  var chosen: any[] = [];
  if (input.operations && input.frozen) {
    var reserve = input.startToken && nk.sqlQuery(
      'SELECT array_to_json(question_ids)::text ids FROM tournament_question_reserves WHERE match_id=$1 AND start_token=$2',
      [input.matchId,input.startToken]);
    if (Array.isArray(reserve) && reserve.length) {
      chosen = JSON.parse(reserve[0].ids).map(function(id: string) { return {id: id}; });
    } else {
      var sql = `SELECT DISTINCT ON (selection_key) question_id AS id, category, difficulty,
          selection_key AS "selectionKey", family_key AS "familyKey"
        FROM tournament_start_candidates($1,$2,$3::uuid[]) ORDER BY selection_key,question_id`;
      var limit = Math.max(192,input.needed * 12);
      var params: any[] = [input.matchId,input.category,input.excludedIds];
      var sampleRows = nk.sqlQuery(`SELECT ranked.* FROM (
        SELECT bank.*, row_number() OVER (PARTITION BY difficulty ORDER BY random()) AS n
        FROM (${sql}) bank
      ) ranked WHERE n <= $4`, params.concat([limit]));
      var sampled = Array.isArray(sampleRows) ? sampleRows : [];
      chosen = selectQuestionsFromList(input.category,sampled,nk,logger,input.recentIds,input.needed,false,input.selection);
      var diag = input.selection && input.selection.diagnostics;
      var legacyBucket = Math.round(input.needed * 2 / 7);
      var targets = diag ? diag.target : [legacyBucket,input.needed-2*legacyBucket,legacyBucket];
      var actual = [0,0,0], available = [0,0,0];
      sampled.forEach(function(q) { available[q.difficulty === 'hard' ? 2 : q.difficulty === 'easy' ? 0 : 1]++; });
      chosen.forEach(function(q) { actual[q.difficulty === 'hard' ? 2 : q.difficulty === 'easy' ? 0 : 1]++; });
      var difficultyShortage = actual.some(function(n,i) { return n < targets[i] && available[i] >= limit; });
      var repeated = chosen.some(function(q) { return input.recentIds.indexOf(q.id) >= 0; });
      // Preserve strict freshness and difficulty policy for sparse categories.
      if (available.some(function(n) { return n >= limit; }) && (chosen.length < input.needed || repeated || difficultyShortage ||
          (diag && (diag.repeated || diag.familyRelaxations)))) {
        var allRows = nk.sqlQuery(sql,params);
        chosen = selectQuestionsFromList(input.category,Array.isArray(allRows) ? allRows : [],nk,logger,input.recentIds,input.needed,false,input.selection);
      }
      if (input.startToken && chosen.length === input.needed) {
        var saved = nk.sqlQuery(`INSERT INTO tournament_question_reserves(match_id,start_token,question_ids)
          SELECT id,$2,$3::uuid[] FROM tournament_matches WHERE id=$1 AND nakama_match_id=$2 AND status='in_progress'
          ON CONFLICT(match_id,start_token) DO UPDATE SET start_token=excluded.start_token
          RETURNING array_to_json(question_ids)::text ids`,[input.matchId,input.startToken,chosen.map(function(q){return q.id;})]);
        if (!Array.isArray(saved) || !saved.length) throw new Error('Tournament start ownership expired');
        chosen = JSON.parse(saved[0].ids).map(function(id: string) { return {id: id}; });
      }
    }
  } else {
    var result = input.frozen ? nk.sqlQuery(`SELECT question_id AS id, category,
      content->>'difficulty' AS difficulty,
      coalesce(nullif(content->>'selection_key',''),question_selection_key(content)) AS "selectionKey",
      content->>'family_key' AS "familyKey"
      FROM tournament_question_snapshots WHERE tournament_id=$1 AND category=$2 AND question_id IN (SELECT question_id FROM event_frozen_bank($1)) ORDER BY question_id`,
      [input.tournamentId,input.category]) : nk.sqlQuery(`SELECT id,category,difficulty,selection_key AS "selectionKey",family_key AS "familyKey"
      FROM questions WHERE is_active AND selection_valid AND category=$1 AND id=ANY($2::uuid[]) ORDER BY id`,
      [input.category,input.poolIds]);
    var metadata: any[] = Array.isArray(result) ? result : [];
    var excludedIds: {[id: string]: boolean} = {}, excludedContent: {[key: string]: boolean} = {};
    input.excludedIds.forEach(function(id) { excludedIds[id] = true; });
    metadata.forEach(function(q) { if (excludedIds[q.id] && q.selectionKey) excludedContent[q.selectionKey] = true; });
    metadata = metadata.filter(function(q) { return !excludedIds[q.id] && !excludedContent[q.selectionKey]; });
    chosen = selectQuestionsFromList(input.category, metadata, nk, logger, input.recentIds,
      input.needed, false, input.selection);
  }
  if (chosen.length !== input.needed) throw new Error('Not enough unique tournament questions');
  var ids = chosen.map(function(q) { return q.id; });
  var content = input.frozen ? nk.sqlQuery(`SELECT (jsonb_populate_record(NULL::questions,
    content || jsonb_build_object('selection_key',coalesce(nullif(content->>'selection_key',''),question_selection_key(content))))).*
    FROM tournament_question_snapshots WHERE tournament_id=$1 AND category=$2 AND question_id=ANY($3::uuid[])
      AND (SELECT admit_frozen_event_questions($1,$3::uuid[]))`,
    [input.tournamentId,input.category,ids]) : nk.sqlQuery(`SELECT * FROM questions
    WHERE is_active AND selection_valid AND category=$1 AND id=ANY($2::uuid[])`, [input.category,ids]);
  var byId: {[id: string]: any} = {};
  (Array.isArray(content) ? content : []).forEach(function(row) { byId[row.id] = decodePlayableQuestion(row); });
  return chosen.map(function(meta) {
    var question = byId[meta.id];
    if (!question || (meta.selectionKey && question.selectionKey !== meta.selectionKey)) throw new Error('Tournament question bank changed during selection');
    return question;
  });
}
