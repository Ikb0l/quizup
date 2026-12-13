import { getCategoriesFromDb, invalidateConfigCache } from './config';
import { getSelectionPolicy, normalizeSelectionPolicy, difficultyTargets } from './question-selection';
import { parseJsonb } from '../features/helpers';

function rows(nk: nkruntime.Nakama, sql: string, params: any[] = []): any[] {
  var result = nk.sqlQuery(sql, params); return Array.isArray(result) ? result : [];
}

export function questionSelectionReadiness(nk: nkruntime.Nakama, logger: nkruntime.Logger, category?: string): any {
  var categories = getCategoriesFromDb(nk, logger, true), policy = getSelectionPolicy(nk, logger);
  var current = rows(nk, "SELECT config_value::text AS value FROM game_config WHERE config_key='question_selection'");
  var expectedPolicy = current.length ? parseJsonb(current[0].value, {}) : null;
  var data = rows(nk, `WITH active AS (SELECT id,category,selection_key,selection_valid,difficulty FROM questions WHERE is_active AND ($1::text IS NULL OR category=$1)),
    unique_items AS (SELECT DISTINCT ON(category,selection_key) category,selection_key,difficulty FROM active WHERE selection_valid ORDER BY category,selection_key,id),
    counts AS (SELECT category,count(*)::int AS active,count(*) FILTER(WHERE NOT selection_valid)::int AS invalid FROM active GROUP BY category),
    usable AS (SELECT category,count(*)::int AS unique_count,count(*) FILTER(WHERE difficulty='easy')::int AS easy,
      count(*) FILTER(WHERE difficulty='medium')::int AS medium,count(*) FILTER(WHERE difficulty='hard')::int AS hard FROM unique_items GROUP BY category)
    SELECT c.category_key AS category,c.name,coalesce(a.active,0) AS active,coalesce(a.invalid,0) AS invalid,
      coalesce(u.unique_count,0) AS unique_count,coalesce(u.easy,0) AS easy,coalesce(u.medium,0) AS medium,coalesce(u.hard,0) AS hard,
      coalesce(r.revision,0)::text AS revision FROM categories c LEFT JOIN counts a ON a.category=c.category_key
      LEFT JOIN usable u ON u.category=c.category_key LEFT JOIN question_bank_revisions r ON r.category=c.category_key
      WHERE c.is_active AND ($1::text IS NULL OR c.category_key=$1) ORDER BY c.name LIMIT 500`, [category || null]);
  var topics = data.map(function(row) {
    var settings = categories[row.category] || {}, count = Number(settings.questionsPerMatch) || 15;
    var target = difficultyTargets(count, policy.difficultyWeights), available = [Number(row.easy), Number(row.medium), Number(row.hard)];
    var required = Math.max(count, Number(settings.minQuestionsRequired) || 1);
    return { category: row.category, name: row.name, revision: row.revision, active: Number(row.active), invalid: Number(row.invalid),
      unique: Number(row.unique_count), duplicates: Math.max(0, Number(row.active) - Number(row.invalid) - Number(row.unique_count)),
      difficulty: available, target: target, regulation: count, ready: Number(row.unique_count) >= required,
      overtimeReady: Number(row.unique_count) >= Math.max(required, count + 15),
      difficultyReady: target.every(function(n, i) { return available[i] >= n; }),
      historyQuestions: Math.min(policy.maxHistoryQuestions, Math.max(50, count * policy.historyGames)),
      // Sufficient capacity for two disjoint full history windows plus reserves;
      // this is a conservative capacity indicator, not a repeat-rate forecast.
      freshCapacity: Number(row.unique_count) >= 2 * Math.min(policy.maxHistoryQuestions, Math.max(50, count * policy.historyGames)) + count + 15 };
  });
  var recent = rows(nk, `WITH recent AS (SELECT * FROM question_selection_events WHERE ($1::text IS NULL OR category=$1)
    ORDER BY created_at DESC LIMIT 1000)
    SELECT count(*)::int AS samples,count(*) FILTER(WHERE (diagnostics->>'repeated')::int>0)::int AS relaxed,
      count(*) FILTER(WHERE (diagnostics->>'historyDegraded')::boolean)::int AS degraded,
      count(*) FILTER(WHERE diagnostics->>'reason'='difficulty_shortage')::int AS shortages,
      (SELECT count(DISTINCT q.selection_key)::int FROM recent r CROSS JOIN unnest(r.question_keys) k
        JOIN questions q ON q.selection_key=k AND q.category=r.category AND q.is_active AND q.selection_valid) AS covered
    FROM recent`, [category || null]);
  return { policy: policy, expectedPolicy: expectedPolicy, topics: topics, recent: recent[0] || { samples: 0, relaxed: 0, degraded: 0, shortages: 0, covered: 0 } };
}

export function saveQuestionSelectionPolicy(nk: nkruntime.Nakama, request: any): any {
  var policy = normalizeSelectionPolicy(request.policy);
  if (!Object.prototype.hasOwnProperty.call(request, 'expectedPolicy')) throw new Error('Reload question settings before saving');
  var result = rows(nk, `INSERT INTO game_config(config_key,config_value) SELECT 'question_selection',$1::jsonb
    WHERE $2::jsonb IS NULL OR EXISTS(SELECT 1 FROM game_config WHERE config_key='question_selection')
    ON CONFLICT(config_key) DO UPDATE SET config_value=EXCLUDED.config_value
      WHERE game_config.config_value=$2::jsonb RETURNING config_value::text AS value`,
    [JSON.stringify(policy), request.expectedPolicy === null ? null : JSON.stringify(request.expectedPolicy)]);
  if (!result.length) throw new Error('EDIT_CONFLICT: Selection settings changed; reload before saving');
  invalidateConfigCache();
  return { policy: policy };
}

export function previewQuestionBankActivation(nk: nkruntime.Nakama, logger: nkruntime.Logger, id: string): any {
  var categories = getCategoriesFromDb(nk, logger, true);
  var scope = rows(nk, 'SELECT question_import_scope_changed($1) AS changed', [id]);
  var scopeChanged = scope.length > 0 && scope[0].changed === true;
  var items = rows(nk, `SELECT c.category,coalesce(r.revision,0)::text AS revision,
    (SELECT count(*)::int FROM questions WHERE category=c.category AND is_active) AS current,
    (SELECT count(DISTINCT selection_key)::int FROM questions WHERE bank_import_id=$1 AND category=c.category AND selection_valid) AS staged,
    (SELECT count(*)::int FROM questions WHERE bank_import_id=$1 AND category=c.category AND NOT selection_valid) AS invalid
    FROM (SELECT DISTINCT content->>'category' AS category FROM admin_question_import_rows WHERE import_id=$1 AND error IS NULL) c
    LEFT JOIN question_bank_revisions r ON r.category=c.category ORDER BY c.category`, [id]);
  var revisions: any = {};
  items.forEach(function(row) {
    revisions[row.category] = row.revision;
    var topic = categories[row.category];
    row.required = topic ? Math.max(Number(topic.questionsPerMatch) || 15, Number(topic.minQuestionsRequired) || 1) : 1;
    row.ready = !!topic && Number(row.staged) >= row.required && Number(row.invalid) === 0;
  });
  var activation = rows(nk, 'SELECT restored FROM question_bank_activations WHERE import_id=$1', [id]);
  return { topics: items, revisions: revisions, scopeChanged: scopeChanged,
    ready: !scopeChanged && items.length > 0 && items.every(function(row) { return row.ready; }),
    activated: activation.length > 0, restored: activation.length > 0 && activation[0].restored === true };
}
