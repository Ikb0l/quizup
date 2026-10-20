import { getQuestionCountCapForCategory } from '../features/tournaments';
import { requireAdminCapability } from './admin';
import { parseJsonb } from '../features/helpers';

export function rpcAdminCategoryImpact(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'categories.manage');
  var request = JSON.parse(payload || '{}');
  var result = nk.sqlQuery(`WITH RECURSIVE tree AS (
    SELECT id,category_key FROM categories WHERE id=$1::uuid
    UNION ALL SELECT c.id,c.category_key FROM categories c JOIN tree p ON c.parent_id=p.id
  ), ancestors AS (
    SELECT id,parent_id,category_key FROM categories WHERE id=$1::uuid
    UNION ALL SELECT c.id,c.parent_id,c.category_key FROM categories c JOIN ancestors p ON c.id=p.parent_id
  ) SELECT GREATEST((SELECT count(*) FROM tree)-1,0)::int AS children,
    (SELECT count(*) FROM questions WHERE category IN (SELECT category_key FROM tree))::int AS questions,
    (SELECT count(*) FROM tournaments WHERE status IN ('upcoming','registration','in_progress','paused')
      AND (category IN (SELECT category_key FROM tree UNION SELECT category_key FROM ancestors)
        OR question_pool_ids && ARRAY(SELECT id FROM questions WHERE category IN (SELECT category_key FROM tree))))::int AS tournaments`, [request.categoryId]);
  return JSON.stringify(Array.isArray(result) && result.length ? result[0] : {});
}

export function rpcAdminTournamentPreflight(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'tournaments.view');
  var request = JSON.parse(payload || '{}');
  var count = Number(request.questionCount);
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new Error('Question count must be between 1 and 1000');
  var cap = getQuestionCountCapForCategory(nk, logger, request.category);
  if (count > cap) return JSON.stringify({ready:false,available:0,required:count,topics:[],errors:['Question count exceeds the allowed maximum for this topic (' + cap + ')']});
  var pool = request.questionPoolIds;
  if (pool !== undefined && (!Array.isArray(pool) || pool.some(function(id: any) {
    return typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  }))) throw new Error('Choose valid question IDs');
  var result = nk.sqlQuery('SELECT tournament_content_readiness($1,$2::uuid[],$3)::text AS data',
    [request.category || null, pool && pool.length ? '{' + pool.join(',') + '}' : null, count + (request.overtimeEnabled === false ? 0 : 15)]);
  return JSON.stringify(parseJsonb(Array.isArray(result) && result.length ? result[0].data : null, {}));
}

export function rpcAdminBeginQuestionExport(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'questions.export');
  var filters = JSON.parse(payload || '{}');
  var id = nk.uuidv4();
  nk.sqlQuery('SELECT create_question_export($1,$2,$3::jsonb)', [id,ctx.userId,JSON.stringify(filters)]);
  return JSON.stringify({exportId:id});
}
