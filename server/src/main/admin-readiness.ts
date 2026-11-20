import { getQuestionCountCapForCategory } from '../features/tournaments';
import { getAdminCapabilities, requireAdminCapability } from './admin';
import { parseJsonb } from '../features/helpers';

export function rpcAdminCategoryImpact(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var admin = requireAdminCapability(ctx, nk, logger, 'categories.manage');
  var request = JSON.parse(payload || '{}');
  var result = nk.sqlQuery(`WITH RECURSIVE tree AS (
    SELECT id,category_key FROM categories WHERE id=$1::uuid
    UNION ALL SELECT c.id,c.category_key FROM categories c JOIN tree p ON c.parent_id=p.id
  ) SELECT GREATEST((SELECT count(*) FROM tree)-1,0)::int AS children,
    (SELECT count(*) FROM questions WHERE category IN (SELECT category_key FROM tree))::int AS questions`, [request.categoryId]);
  var summary = Array.isArray(result) && result.length ? result[0] : {};
  var capabilities = getAdminCapabilities(admin.adminLevel);
  var dependencies = nk.sqlQuery('SELECT * FROM topic_bank_dependencies($1::uuid) ORDER BY kind,label,id', [request.categoryId]);
  summary.reservations = (Array.isArray(dependencies) ? dependencies : []).map(function(row:any) {
    var canView = capabilities.indexOf(row.kind === 'tournament' ? 'tournaments.view' : 'seasons.view') >= 0;
    return {kind: row.kind, id: canView ? row.id : undefined,
      label: canView ? row.label : 'a protected competition', stage: canView ? row.stage : 'reserved'};
  });
  summary.tournaments = summary.reservations.filter(function(row:any) { return row.kind === 'tournament'; }).length;
  return JSON.stringify(summary);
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
  var policy = request.bankPolicy || 'private';
  var result = nk.sqlQuery('SELECT event_bank_readiness($1,$2::uuid[],$3,$4)::text AS data',
    [request.category || null, pool && pool.length ? '{' + pool.join(',') + '}' : null, count + (request.overtimeEnabled === false ? 0 : 15),policy]);
  var info:any=parseJsonb(Array.isArray(result) && result.length ? result[0].data : null, {});
  if (request.showCounts===true) {
    var counts=nk.sqlQuery('SELECT event_bank_counts($1,$2::uuid[],$3)::text AS counts',
      [request.category || null,pool && pool.length ? '{'+pool.join(',')+'}' : null,policy]);
    if (Array.isArray(counts) && counts.length) info.counts=parseJsonb(counts[0].counts,{});
  }
  if ([8,16,32,64,128].indexOf(request.bracketSize)>=0) {
    var budget=nk.sqlQuery('SELECT tournament_budget_games($1,$2,$3::jsonb,$4,$5) AS games,event_budget_pool($6,$7::uuid[],$8,$9) AS available',
      [request.bracketSize,request.format,JSON.stringify(request.bestOfByRound || {}),request.grandFinalReset===true,Number(request.replayBudget ?? 2),request.category || null,pool && pool.length ? '{'+pool.join(',')+'}' : null,policy,info.required]);
    if (Array.isArray(budget) && budget.length) {
      info.recommended=Number(budget[0].games)*info.required;
      info.budgetAvailable=Number(budget[0].available);
    }
  }
  return JSON.stringify(info);
}

export function rpcAdminBeginQuestionExport(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  requireAdminCapability(ctx, nk, logger, 'questions.export');
  var filters = JSON.parse(payload || '{}');
  if (filters.packageVersion===3) {
    if (filters.exportId) {
      var offset=Number(filters.offset);
      if (!Number.isInteger(offset) || offset<0) throw new Error('Invalid backup page');
      var header=nk.sqlQuery(`SELECT CASE WHEN $3::int=0 THEN categories::text END AS topics FROM admin_question_exports
        WHERE id=$1 AND owner_id=$2 AND expires_at>now()`,[filters.exportId,ctx.userId,offset]);
      if (!Array.isArray(header) || !header.length) throw new Error('Backup expired. Export the library again.');
      var page=nk.sqlQuery(`WITH page AS (SELECT ordinal,content::text AS item FROM admin_question_backup_rows
        WHERE export_id=$1 AND ordinal>$2 ORDER BY ordinal LIMIT 500), sized AS (
        SELECT *,sum(octet_length(item)) OVER(ORDER BY ordinal) AS bytes FROM page)
        SELECT item FROM sized WHERE bytes<=524288 OR ordinal=$2+1 ORDER BY ordinal`,[filters.exportId,offset]);
      if (!Array.isArray(page)) throw new Error('Backup page unavailable.');
      return JSON.stringify({rows:page.map(function(r:any){return JSON.parse(r.item);}),topics:header[0].topics ? JSON.parse(header[0].topics) : undefined});
    }
    var packageId=nk.uuidv4();
    var snapshot=nk.sqlQuery('SELECT create_question_backup($1,$2) AS count',[packageId,ctx.userId]);
    if (!Array.isArray(snapshot) || !snapshot.length) throw new Error('Backup snapshot unavailable.');
    return JSON.stringify({exportId:packageId,count:Number(snapshot[0].count)});
  }
  var id = nk.uuidv4();
  nk.sqlQuery('SELECT create_question_export($1,$2,$3::jsonb)', [id,ctx.userId,JSON.stringify(filters)]);
  return JSON.stringify({exportId:id});
}
