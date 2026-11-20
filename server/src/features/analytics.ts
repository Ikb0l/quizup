// ============================================================================
import { requireAdminCapability } from '../main/admin';

// ANALYTICS RPCs (Admin)
// ============================================================================

export function rpcAdminGetAnalyticsDashboard(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminCapability(ctx, nk, logger, 'analytics.view');

    // Get today's stats
    var today = new Date().toISOString().split('T')[0];
    var weekAgo = new Date(Date.now() - 6 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    var monthAgo = new Date(Date.now() - 29 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    var pipelineRows = nk.sqlQuery(`SELECT coverage_start_at::text AS coverage_start_at,coverage_start_date::text AS coverage_start_date,
      last_activity_at::text AS last_activity_at,
      GREATEST(last_match_at,(SELECT completed_at FROM match_history ORDER BY completed_at DESC LIMIT 1))::text AS last_match_at,
      last_retention_at::text AS last_retention_at,last_error_at::text AS last_error_at,last_error
      FROM analytics_pipeline_state WHERE singleton=true`);
    var pipeline = Array.isArray(pipelineRows) && pipelineRows.length > 0 ? pipelineRows[0] : null;

    // DAU - users active today
    var dauResult = nk.sqlQuery(
      `SELECT COUNT(DISTINCT user_id) as count FROM user_activity_daily WHERE activity_date = $1`,
      [today]
    );
    var dauRows = Array.isArray(dauResult) ? dauResult : [];
    var dau = dauRows.length > 0 ? parseInt(dauRows[0].count) || 0 : 0;

    // WAU - users active in last 7 days
    var wauResult = nk.sqlQuery(
      `SELECT COUNT(DISTINCT user_id) as count FROM user_activity_daily WHERE activity_date >= $1`,
      [weekAgo]
    );
    var wauRows = Array.isArray(wauResult) ? wauResult : [];
    var wau = wauRows.length > 0 ? parseInt(wauRows[0].count) || 0 : 0;

    // MAU - users active in last 30 days
    var mauResult = nk.sqlQuery(
      `SELECT COUNT(DISTINCT user_id) as count FROM user_activity_daily WHERE activity_date >= $1`,
      [monthAgo]
    );
    var mauRows = Array.isArray(mauResult) ? mauResult : [];
    var mau = mauRows.length > 0 ? parseInt(mauRows[0].count) || 0 : 0;

    // Total users
    var totalUsersResult = nk.sqlQuery(
      `SELECT COUNT(DISTINCT user_id) as count FROM storage WHERE collection = 'player_data'`
    );
    var totalUsersRows = Array.isArray(totalUsersResult) ? totalUsersResult : [];
    var totalUsers = totalUsersRows.length > 0 ? parseInt(totalUsersRows[0].count) || 0 : 0;

    // Matches today
    var matchesResult = nk.sqlQuery(
      `SELECT COUNT(*) as count FROM match_history WHERE completed_at >= $1`,
      [today]
    );
    var matchesRows = Array.isArray(matchesResult) ? matchesResult : [];
    var matchesToday = matchesRows.length > 0 ? parseInt(matchesRows[0].count) || 0 : 0;

    // Total donations
    var donationsResult = nk.sqlQuery(
      `SELECT COALESCE(SUM(amount_cents), 0) as total FROM donations WHERE payment_status = 'completed' AND currency='USD'`
    );
    var donationsRows = Array.isArray(donationsResult) ? donationsResult : [];
    var totalDonations = donationsRows.length > 0 ? parseInt(donationsRows[0].total) || 0 : 0;

    // Active tournaments
    var tournamentsResult = nk.sqlQuery(
      `SELECT COUNT(*) as count FROM tournaments WHERE status = 'in_progress'`
    );
    var tournamentsRows = Array.isArray(tournamentsResult) ? tournamentsResult : [];
    var activeTournaments = tournamentsRows.length > 0 ? parseInt(tournamentsRows[0].count) || 0 : 0;

    return JSON.stringify({
      dau: pipeline && pipeline.last_activity_at && Date.parse(pipeline.coverage_start_at) <= Date.parse(today + 'T00:00:00Z') ? dau : null,
      wau: pipeline && pipeline.last_activity_at && Date.parse(pipeline.coverage_start_at) <= Date.parse(weekAgo + 'T00:00:00Z') ? wau : null,
      mau: pipeline && pipeline.last_activity_at && Date.parse(pipeline.coverage_start_at) <= Date.parse(monthAgo + 'T00:00:00Z') ? mau : null,
      activityPipeline: pipeline ? {
        coverageStartAt: pipeline.coverage_start_at,
        coverageStartDate: pipeline.coverage_start_date,
        lastActivityAt: pipeline.last_activity_at,
        lastMatchAt: pipeline.last_match_at,
        lastRetentionAt: pipeline.last_retention_at,
        lastErrorAt: pipeline.last_error_at,
        lastError: pipeline.last_error,
      } : null,
      totalUsers: totalUsers,
      matchesToday: matchesToday,
      donationCurrency: 'USD',
      totalDonationsCents: totalDonations,
      activeTournaments: activeTournaments,
      timestamp: Date.now(),
    });
  } catch (error) {
    logger.error('Error getting analytics dashboard: ' + error);
    throw error;
  }
}

export function rpcAdminGetUserEngagement(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminCapability(ctx, nk, logger, 'analytics.view');
    var request = JSON.parse(payload || '{}');

    var days = request.days === undefined ? 30 : request.days;
    if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('days must be an integer from 1 to 365');
    // Inclusive UTC calendar window: today and the preceding days-1 dates.
    var startDate = new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    var endDate = new Date().toISOString().split('T')[0];

    var result = nk.sqlQuery(
      `SELECT activity_date,
              COUNT(DISTINCT user_id) as active_users,
              SUM(matches_played) as total_matches,
              SUM(session_count) as total_sessions,
              SUM(total_session_seconds) as total_session_seconds
       FROM user_activity_daily
       WHERE activity_date >= $1 AND activity_date <= $2
       GROUP BY activity_date
       ORDER BY activity_date`,
      [startDate, endDate]
    );
    var rows = Array.isArray(result) ? result : [];

    var data = rows.map(function(row: any) {
      return {
        date: row.activity_date,
        activeUsers: parseInt(row.active_users) || 0,
        totalMatches: parseInt(row.total_matches) || 0,
        totalSessions: parseInt(row.total_sessions) || 0,
        totalSessionSeconds: parseFloat(row.total_session_seconds) || 0,
        avgSessionSeconds: Number(row.total_sessions) > 0
          ? (parseFloat(row.total_session_seconds) || 0) / Number(row.total_sessions) : null,
      };
    });

    return JSON.stringify({
      data: data,
      days: days,
    });
  } catch (error) {
    logger.error('Error getting user engagement: ' + error);
    throw error;
  }
}

export function rpcAdminGetQuestionAnalytics(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminCapability(ctx, nk, logger, 'analytics.view');
    var request = JSON.parse(payload || '{}');

    var category = request.category;
    var difficulty = request.difficulty;
    var sortBy = request.sortBy || 'accuracy'; // accuracy, time, shown
    var limit = Math.min(request.limit || 50, 100);

    var query = `SELECT q.id, q.category, q.difficulty, q.question_text,
                        q.revision,coalesce(a.shown,0) AS times_shown,coalesce(a.correct,0) AS times_correct,
                        CASE WHEN a.answered>0 THEN a.answer_time_ms/a.answered ELSE 0 END AS average_answer_time_ms,
                        CASE WHEN a.shown>=20 THEN ROUND(a.correct::numeric/a.shown*100,1) ELSE NULL END AS accuracy_pct
                 FROM questions q LEFT JOIN LATERAL (
                   SELECT sum(shown) AS shown,sum(correct) AS correct,sum(answered) AS answered,sum(answer_time_ms) AS answer_time_ms
                   FROM question_revision_analytics WHERE question_id=q.id AND revision=q.revision
                 ) a ON true
                 WHERE q.is_active = true`;
    var params: any[] = [];

    if (category) {
      params.push(category);
      query += ` AND q.category = $` + params.length;
    }

    if (difficulty) {
      params.push(difficulty);
      query += ` AND q.difficulty = $` + params.length;
    }

    if (sortBy === 'accuracy') {
      query += ` ORDER BY accuracy_pct ASC NULLS LAST`; // Hardest first
    } else if (sortBy === 'time') {
      query += ` ORDER BY average_answer_time_ms DESC NULLS LAST`; // Slowest first
    } else {
      query += ` ORDER BY times_shown DESC`; // Most shown first
    }

    params.push(limit);
    query += ` LIMIT $` + params.length;

    var result = nk.sqlQuery(query, params);
    var rows = Array.isArray(result) ? result : [];

    var questions = rows.map(function(row: any) {
      return {
        id: row.id,
        category: row.category,
        difficulty: row.difficulty,
        questionText: row.question_text.substring(0, 100) + (row.question_text.length > 100 ? '...' : ''),
        timesShown: parseInt(row.times_shown) || 0,
        timesCorrect: parseInt(row.times_correct) || 0,
        accuracyPct: row.accuracy_pct == null ? null : Number(row.accuracy_pct),
        revision: Number(row.revision || 1), sampleSufficient: Number(row.times_shown || 0) >= 20,
        avgAnswerTimeMs: parseInt(row.average_answer_time_ms) || 0,
      };
    });

    return JSON.stringify({
      questions: questions,
      sortBy: sortBy,
    });
  } catch (error) {
    logger.error('Error getting question analytics: ' + error);
    throw error;
  }
}

export function rpcAdminGetTournamentAnalytics(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminCapability(ctx, nk, logger, 'analytics.view');

    // Total tournaments by status
    var statusResult = nk.sqlQuery(
      `SELECT status, COUNT(*) as count FROM tournaments GROUP BY status`
    );
    var statusRows = Array.isArray(statusResult) ? statusResult : [];

    var byStatus: {[key: string]: number} = {};
    for (var i = 0; i < statusRows.length; i++) {
      byStatus[statusRows[i].status] = parseInt(statusRows[i].count) || 0;
    }

    // Total participants
    var partResult = nk.sqlQuery(
      `SELECT COUNT(*) as total, COUNT(DISTINCT user_id) as unique_users FROM tournament_participants`
    );
    var partRows = Array.isArray(partResult) ? partResult : [];
    var totalParticipations = partRows.length > 0 ? parseInt(partRows[0].total) || 0 : 0;
    var uniqueParticipants = partRows.length > 0 ? parseInt(partRows[0].unique_users) || 0 : 0;

    // Avg participants per tournament
    var avgResult = nk.sqlQuery(
      `SELECT AVG(participant_count) as avg_participants
       FROM (SELECT t.id, COUNT(p.id) as participant_count
             FROM tournaments t LEFT JOIN tournament_participants p ON p.tournament_id=t.id
             GROUP BY t.id) sub`
    );
    var avgRows = Array.isArray(avgResult) ? avgResult : [];
    var avgParticipants = avgRows.length > 0 ? Math.round(parseFloat(avgRows[0].avg_participants) || 0) : 0;

    // Completion rate
    var completionResult = nk.sqlQuery(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'completed') as completed,
         COUNT(*) FILTER (WHERE status = 'cancelled') as cancelled,
         COUNT(*) as total
       FROM tournaments WHERE status IN ('completed', 'cancelled')`
    );
    var completionRows = Array.isArray(completionResult) ? completionResult : [];
    var completionRate = 0;
    if (completionRows.length > 0 && parseInt(completionRows[0].total) > 0) {
      completionRate = Math.round((parseInt(completionRows[0].completed) / parseInt(completionRows[0].total)) * 100);
    }

    return JSON.stringify({
      byStatus: byStatus,
      totalParticipations: totalParticipations,
      uniqueParticipants: uniqueParticipants,
      avgParticipantsPerTournament: avgParticipants,
      completionRate: completionRate,
    });
  } catch (error) {
    logger.error('Error getting tournament analytics: ' + error);
    throw error;
  }
}

export function rpcAdminGetRetentionCohorts(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string {
  try {
    requireAdminCapability(ctx, nk, logger, 'analytics.view');

    nk.sqlExec('SELECT refresh_retention_cohorts()');

    var result = nk.sqlQuery(
      `SELECT cohort_date, cohort_size, day_1_retained, day_7_retained, day_30_retained
       FROM retention_cohorts
       WHERE cohort_date >= (SELECT coverage_start_date FROM analytics_pipeline_state WHERE singleton=true)
       ORDER BY cohort_date DESC
       LIMIT 12`
    );
    var rows = Array.isArray(result) ? result : [];

    var todayMs = Date.parse(new Date().toISOString().split('T')[0] + 'T00:00:00Z');
    var cohorts = rows.map(function(row: any) {
      var size = parseInt(row.cohort_size) || 1;
      var date = String(row.cohort_date).slice(0, 10);
      var age = Math.floor((todayMs - Date.parse(date + 'T00:00:00Z')) / 86400000);
      return {
        cohortDate: date,
        cohortSize: size,
        day1Pct: age >= 1 ? Math.round((parseInt(row.day_1_retained) || 0) / size * 100) : null,
        day7Pct: age >= 7 ? Math.round((parseInt(row.day_7_retained) || 0) / size * 100) : null,
        day30Pct: age >= 30 ? Math.round((parseInt(row.day_30_retained) || 0) / size * 100) : null,
      };
    });

    return JSON.stringify({
      cohorts: cohorts,
    });
  } catch (error) {
    logger.error('Error getting retention cohorts: ' + error);
    throw error;
  }
}

// ============================================================================
