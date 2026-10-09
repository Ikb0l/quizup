import { requireAdminCapability } from '../admin';
import { validateSeasonRules } from '../../shared/seasons';
import { validateChampionshipConfig } from './championship';
import { requireSeasonUser, seasonId, seasonRequest, seasonRevision, seasonSql } from './db';

function auth(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, capability: string): string {
  requireAdminCapability(ctx, nk, logger, capability);
  return requireSeasonUser(ctx);
}
function canonical(value: any): any {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    var result: any = {};
    Object.keys(value).sort().forEach(function(key) { if (value[key] !== undefined) result[key] = canonical(value[key]); });
    return result;
  }
  return value;
}
function hash(nk: nkruntime.Nakama, request: any): string { return nk.sha256Hash(JSON.stringify(canonical(request))); }

export function rpcAdminSeasonSetupOptionsV1(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  auth(ctx, logger, nk, 'seasons.view'); seasonRequest(payload, []);
  return JSON.stringify(seasonSql(nk, `WITH public_counts AS MATERIALIZED (
    SELECT category,count(*) playable FROM public_question_catalogue() GROUP BY category
  ), bank_counts AS MATERIALIZED (
    SELECT category,count(DISTINCT selection_key) playable FROM private_question_catalogue() GROUP BY category
  ), topics AS (
    SELECT c.*,season_topic_policy(c.id)->>'mode' scope,coalesce(q.playable,0) playable FROM categories c
    LEFT JOIN public_counts q ON q.category=c.category_key
    WHERE public_category_available(c.category_key) AND NOT EXISTS(SELECT 1 FROM categories child WHERE child.parent_id=c.id AND child.is_active)
  ) SELECT jsonb_build_object('topics',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'key',category_key,'label',jsonb_build_object('en',name,'uz',name),
    'revision',rating_policy_version,'scope',scope,'questionCount',playable) ORDER BY name,id) FROM topics
    WHERE scope IN('global','topic') AND playable>=greatest(3,coalesce(min_questions_required,1)) AND coalesce(questions_per_match,10)>=3),'[]'::jsonb),
    'banks',coalesce((SELECT jsonb_agg(jsonb_build_object('key',c.category_key,'name',c.name,'questionCount',coalesce(b.playable,0)) ORDER BY c.name,c.id)
      FROM categories c LEFT JOIN bank_counts b ON b.category=c.category_key WHERE c.is_active AND tournament_category_private(c.category_key)
      AND NOT EXISTS(SELECT 1 FROM categories child WHERE child.parent_id=c.id AND child.is_active)),'[]'::jsonb),
    'bankPreferences',coalesce((SELECT jsonb_agg(jsonb_build_object('topicId',topic_id,'bankKey',bank_key)) FROM season_final_bank_preferences),'[]'::jsonb),
    'series',coalesce((SELECT jsonb_agg(season_series_json(id) ORDER BY created_at DESC) FROM
      (SELECT * FROM season_series ORDER BY created_at DESC LIMIT 30) series),'[]'::jsonb),
    'serverNowMs',season_ms(clock_timestamp()))::text AS result`));
}

export function rpcAdminGetSeasonWorkflowV1(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  auth(ctx, logger, nk, 'seasons.view');
  var r = seasonRequest(payload, ['seasonId']);
  return JSON.stringify(seasonSql(nk, 'SELECT season_workflow_detail($1::uuid)::text AS result', [seasonId(r.seasonId)]));
}

export function rpcAdminReviewSeasonSetupV1(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var actor = auth(ctx, logger, nk, 'seasons.edit_drafts');
  var r = seasonRequest(payload, ['operationId','seasonId','expectedRevision','expectedFinalRevision','rules','finalConfig','rewardMode','themeId','recurring']);
  seasonId(r.operationId); if (r.seasonId !== undefined) seasonId(r.seasonId);
  seasonRevision(r.expectedRevision); seasonRevision(r.expectedFinalRevision);
  if (['automatic','theme','custom'].indexOf(r.rewardMode) < 0 || typeof r.recurring !== 'boolean') throw new Error('Invalid season setup');
  if (r.themeId !== undefined && r.themeId !== null && (typeof r.themeId !== 'string' || !/^[a-z_]{1,32}$/.test(r.themeId))) throw new Error('Invalid reward theme');
  var issues = validateSeasonRules(r.rules);
  if (issues.some(function(issue) { return issue.severity === 'blocking'; })) throw new Error('Invalid season rules: ' + JSON.stringify(issues));
  if (r.finalConfig !== null) validateChampionshipConfig(r.finalConfig);
  return JSON.stringify(seasonSql(nk, 'SELECT season_workflow_review($1::uuid,$2::uuid,$3::jsonb,$4)::text AS result', [actor,r.operationId,JSON.stringify(r),hash(nk,r)]));
}

export function rpcAdminScheduleSeasonSetupV1(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var actor = auth(ctx, logger, nk, 'seasons.publish');
  var r = seasonRequest(payload, ['operationId','seasonId','expectedRevision','reviewId']);
  return JSON.stringify(seasonSql(nk, 'SELECT season_workflow_publish($1::uuid,$2::uuid,$3::uuid,$4,$5::uuid,$6)::text AS result',
    [actor,seasonId(r.operationId),seasonId(r.seasonId),seasonRevision(r.expectedRevision),seasonId(r.reviewId),hash(nk,r)]));
}

export function rpcAdminControlSeasonSeriesV1(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  var r = seasonRequest(payload, ['operationId','seriesId','expectedRevision','paused']);
  if (typeof r.paused !== 'boolean') throw new Error('Choose whether to pause monthly recurrence');
  var actor = auth(ctx, logger, nk, r.paused ? 'seasons.operate' : 'seasons.publish');
  return JSON.stringify(seasonSql(nk, 'SELECT season_series_control($1::uuid,$2::uuid,$3::uuid,$4,$5,$6)::text AS result',
    [actor,seasonId(r.operationId),seasonId(r.seriesId),seasonRevision(r.expectedRevision),r.paused,hash(nk,r)]));
}

/** One due series and a bounded reminder batch; durable database state survives restarts. */
export function maintainSeasonAutomation(nk: nkruntime.Nakama, logger: nkruntime.Logger): any {
  var result: any = { processed: 0, reminders: 0 };
  try { result = seasonSql(nk, 'SELECT season_series_maintenance(1)::text AS result'); }
  catch (error) { logger.warn('Season recurrence will retry: ' + error); }
  try { result.reminders = seasonSql(nk, "SELECT jsonb_build_object('count',season_championship_remind(20))::text AS result").count; }
  catch (error) { logger.warn('Championship reminders will retry: ' + error); }
  return result;
}
