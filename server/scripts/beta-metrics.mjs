#!/usr/bin/env node
// Explicit-cohort, read-only evidence from durable participant archives.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const DAY_MS = 86400000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES = new Set(['ranked', 'practice', 'challenge', 'tournament', 'bot']);
const REASONS = new Set(['completed', 'surrender', 'forfeit', 'all_disconnected', 'waiting_timeout', 'insufficient_questions']);

export function parseCohort(value) {
  if (!value || typeof value.label !== 'string' || !value.label.trim() || value.label.length > 120) {
    throw new Error('Cohort requires a label of 1–120 characters.');
  }
  if (!['rehearsal', 'human_beta'].includes(value.kind)) {
    throw new Error('Cohort kind must be rehearsal or human_beta.');
  }
  if (!Array.isArray(value.userIds) || !value.userIds.length || value.userIds.length > 500
    || value.userIds.some(id => typeof id !== 'string' || !UUID.test(id))) {
    throw new Error('Cohort requires 1–500 account UUIDs in userIds.');
  }
  const userIds = [...new Set(value.userIds.map(id => id.toLowerCase()))];
  if (userIds.length !== value.userIds.length) throw new Error('Cohort contains duplicate accounts.');
  return { label: value.label.trim(), kind: value.kind, userIds };
}

export function reportPeriod(since, asOf = new Date().toISOString(), now = Date.now()) {
  const startMs = Date.parse(`${since}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !Number.isFinite(startMs)
    || new Date(startMs).toISOString().slice(0, 10) !== since) {
    throw new Error('--since must be a valid UTC date (YYYY-MM-DD).');
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(asOf)) {
    throw new Error('--as-of must be a UTC timestamp ending in Z.');
  }
  const endMs = Date.parse(asOf);
  if (!Number.isFinite(endMs) || new Date(endMs).toISOString().slice(0, 19) !== asOf.slice(0, 19)
    || endMs <= startMs || endMs > now || endMs - startMs > 90 * DAY_MS) {
    throw new Error('Report period must be positive, at most 90 days, and end no later than now.');
  }
  return { startMs, endMs, startInclusive: new Date(startMs).toISOString(), endExclusive: new Date(endMs).toISOString() };
}

export async function readBetaSnapshot(client, cohort, period) {
  const params = [cohort.userIds, period.startMs, period.endMs];
  // A single pg connection owns this consistent, read-only transaction.
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '15s'");
    const coverage = (await client.query(`SELECT
      (SELECT COUNT(*)::int FROM users WHERE id = ANY($1::uuid[])) AS existing_accounts,
      COUNT(*)::int AS all_participant_snapshots,
      COUNT(*) FILTER (WHERE review IS NULL)::int AS legacy_snapshots_excluded
      FROM player_match_archive
      WHERE user_id = ANY($1::uuid[]) AND completed_at_ms >= $2 AND completed_at_ms < $3`, params)).rows[0];
    const activity = (await client.query(`SELECT DISTINCT user_id::text,
      TO_CHAR(TO_TIMESTAMP(completed_at_ms / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day
      FROM player_match_archive
      WHERE user_id = ANY($1::uuid[]) AND completed_at_ms >= $2 AND completed_at_ms < $3
        AND review IS NOT NULL
      ORDER BY user_id::text, day`, params)).rows;
    const matches = (await client.query(`SELECT match_id,
      ARRAY_AGG(DISTINCT mode) AS modes,
      ARRAY_AGG(DISTINCT NULLIF(summary->>'reason', '')) AS reasons,
      BOOL_OR(COALESCE(summary->>'isBotMatch', 'false') = 'true') AS includes_bot,
      COUNT(*)::int AS participant_snapshots
      FROM player_match_archive
      WHERE user_id = ANY($1::uuid[]) AND completed_at_ms >= $2 AND completed_at_ms < $3
        AND review IS NOT NULL
      GROUP BY match_id ORDER BY match_id`, params)).rows;
    await client.query('COMMIT');
    return { coverage, activity, matches };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

function fraction(numerator, denominator) {
  return { numerator, denominator, percent: denominator ? Math.round(numerator / denominator * 1000) / 10 : null };
}

export function buildBetaReport(cohort, period, snapshot) {
  const players = new Map();
  const days = new Map();
  for (const row of snapshot.activity) {
    if (!players.has(row.user_id)) players.set(row.user_id, new Set());
    players.get(row.user_id).add(row.day);
    if (!days.has(row.day)) days.set(row.day, new Set());
    days.get(row.day).add(row.user_id);
  }
  const retained = offset => {
    let eligible = 0, returned = 0;
    for (const activityDays of players.values()) {
      const first = [...activityDays].sort()[0];
      const targetMs = Date.parse(`${first}T00:00:00.000Z`) + offset * DAY_MS;
      // A partially observed target day never enters the denominator.
      if (targetMs + DAY_MS > period.endMs) continue;
      eligible++;
      if (activityDays.has(new Date(targetMs).toISOString().slice(0, 10))) returned++;
    }
    return { ...fraction(returned, eligible), notYetEligible: players.size - eligible };
  };
  const byMode = new Map();
  const endReasons = {};
  let completed = 0, unknownReason = 0, botOpponentMatches = 0, snapshots = 0;
  for (const match of snapshot.matches) {
    const mode = match.modes.length === 1 && MODES.has(match.modes[0]) ? match.modes[0] : 'unknown_or_inconsistent';
    const reason = match.reasons.length === 1 && REASONS.has(match.reasons[0]) ? match.reasons[0] : 'unknown_or_inconsistent';
    const group = byMode.get(mode) || { mode, matches: 0, completedReasonMatches: 0, forfeitOrAllDisconnectedMatches: 0 };
    group.matches++;
    if (reason === 'completed') { completed++; group.completedReasonMatches++; }
    if (reason === 'forfeit' || reason === 'all_disconnected') group.forfeitOrAllDisconnectedMatches++;
    if (reason === 'unknown_or_inconsistent') unknownReason++;
    if (match.includes_bot) botOpponentMatches++;
    snapshots += match.participant_snapshots;
    endReasons[reason] = (endReasons[reason] || 0) + 1;
    byMode.set(mode, group);
  }
  return {
    schemaVersion: 1,
    cohort: { label: cohort.label, kind: cohort.kind, requestedAccounts: cohort.userIds.length,
      existingAccounts: snapshot.coverage.existing_accounts, missingAccounts: cohort.userIds.length - snapshot.coverage.existing_accounts },
    period: { startInclusive: period.startInclusive, endExclusive: period.endExclusive, timezone: 'UTC' },
    source: 'player_match_archive participant snapshots with review IS NOT NULL; exact requested account cohort only',
    coverage: { allParticipantSnapshotsInWindow: snapshot.coverage.all_participant_snapshots,
      legacySnapshotsExcluded: snapshot.coverage.legacy_snapshots_excluded,
      measuredParticipantSnapshots: snapshots, unknownOrInconsistentReasonMatches: unknownReason },
    activity: { playersWithArchivedPlay: players.size, rosterPlayersWithoutArchivedPlay: cohort.userIds.length - players.size,
      playersOnMultipleUtcDays: [...players.values()].filter(activityDays => activityDays.size > 1).length,
      byDay: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, ids]) => ({ date, players: ids.size })) },
    returningPlay: {
      definition: 'Any qualifying archived match on exactly UTC D1/D7 after first qualifying archived play inside this report window; only fully observed target days are eligible.',
      baselinePlayers: players.size, day1: retained(1), day7: retained(7),
    },
    outcomes: { distinctArchivedMatches: snapshot.matches.length, botOpponentMatches,
      completedReasonShareOfArchives: fraction(completed, snapshot.matches.length),
      byMode: [...byMode.values()].sort((a, b) => a.mode.localeCompare(b.mode)), endReasons },
    unavailableFromArchives: {
      startedMatches: null, allStartedMatchCompletionRate: null, queueWaitMs: null,
      disconnectIncidence: null, reconnectSuccessRate: null, appOpenRetention: null, signupRetention: null,
    },
    limitations: [
      'The operator labels the cohort; archive data cannot prove accounts represent real beta participants. Exclude staff, bots and automated fixtures from a human_beta roster.',
      'Archives omit unfinished, unpersisted and zero-question matches. Completed reason share is not a completion rate for all started matches.',
      'Legacy summaries are excluded from activity and outcomes. Archive outages, deletions or delayed imports can bias results.',
      'First play is relative to --since, not signup or first-ever use. Use an unchanged cohort, --since and source database for follow-up comparisons.',
      'Returning play includes practice, bot, tournament, ranked and challenge archives, including cancelled play; it cannot distinguish prompted from voluntary returns.',
      'A forfeit/all_disconnected end reason does not count every disconnect or a successful reconnect. Use observer or rehearsal evidence for those.',
      'Existing user_activity_daily and retention_cohorts dashboard tables have no writer in the reviewed runtime; they are not used here.',
    ],
  };
}

async function main(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(`Usage: node server/scripts/beta-metrics.mjs --cohort-file FILE --since YYYY-MM-DD [--as-of ISO_UTC]
FILE: {"label":"local rehearsal","kind":"rehearsal","userIds":["account UUID"]}
kind may be human_beta only for an actual recruited human cohort. Maximum 500 accounts / 90 days.
Connection: BETA_DATABASE_URL or explicit PGHOST, PGDATABASE and PGUSER (plus PGPORT/PGPASSWORD as needed).
Output: aggregate JSON to stdout. Reads existing archives in one read-only transaction; no runtime calls.
--as-of defaults to now, is exclusive, and must end in Z. D1/D7 exclude partial target days.`);
    return;
  }
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    if (!['--cohort-file', '--since', '--as-of'].includes(flag) || options[flag] !== undefined
      || !args[index + 1] || args[index + 1].startsWith('--')) throw new Error('Invalid arguments; use --help.');
    options[flag] = args[index + 1];
  }
  if (!options['--cohort-file'] || !options['--since']) throw new Error('--cohort-file and --since are required; use --help.');
  let raw;
  try { raw = JSON.parse(readFileSync(options['--cohort-file'], 'utf8')); }
  catch { throw new Error('Cannot read valid JSON from the cohort file.'); }
  const cohort = parseCohort(raw);
  const period = reportPeriod(options['--since'], options['--as-of']);
  if (!process.env.BETA_DATABASE_URL && !(process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER)) {
    throw new Error('Set BETA_DATABASE_URL or explicit PGHOST, PGDATABASE and PGUSER. No database target is assumed.');
  }
  const require = createRequire(import.meta.url);
  const { Client } = require('pg');
  const client = new Client({ ...(process.env.BETA_DATABASE_URL ? { connectionString: process.env.BETA_DATABASE_URL } : {}),
    application_name: 'quizup-beta-readonly-report', connectionTimeoutMillis: 10000 });
  try {
    await client.connect();
    console.log(JSON.stringify(buildBetaReport(cohort, period, await readBetaSnapshot(client, cohort, period)), null, 2));
  } catch (error) {
    const code = typeof error.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(error.code) ? ` (${error.code})` : '';
    // Driver error messages can contain connection details. Never print them or the DSN.
    throw new Error(`Beta database report failed${code}. Verify the target, read permissions and archive migration 052.`);
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
