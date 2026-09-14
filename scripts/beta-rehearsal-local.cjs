#!/usr/bin/env node
/** Run at most two isolated local tournament rehearsals concurrently. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { parseOptions } = require('../server/scripts/beta-rehearsal-options.cjs');
const ROOT = path.resolve(__dirname, '..');
const options = parseOptions(process.argv.slice(2), true);
if (!options.run) {
  console.log('No changes made. Use --run --size 8 --events 2 --matchmaking --reconnect. API is fixed to 127.0.0.1:7360 and DB to 127.0.0.1:5443.');
} else {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
async function main() {
  fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
  const runId = crypto.randomBytes(4).toString('hex');
  const reportPath = path.join(ROOT, `logs/beta-rehearsal-${runId}-report.json`);
  const children = new Set();
  const startedAt = Date.now();
  let interrupted = false;
  const stop = () => {
    interrupted = true;
    for (const child of children) child.kill('SIGTERM');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  // Each child has its own bounded scenario and up to 105 seconds to drain owned rooms.
  const watchdog = setTimeout(() => {
    interrupted = true;
    for (const child of children) child.kill('SIGKILL');
  }, options.timeoutMs + 150000);
  const args = [path.join(ROOT, 'server/scripts/load-tournament-local.cjs'), '--run',
    '--size', String(options.size), '--timeout-ms', String(options.timeoutMs),
    '--api-port', String(options.apiPort), '--db-port', String(options.dbPort), '--env-file', options.envFile];
  if (options.matchmaking) args.push('--matchmaking');
  if (options.reconnect) args.push('--reconnect');
  console.log(JSON.stringify({ phase: 'beta_rehearsal_started', events: options.events,
    automatedClients: options.size * options.events, report: path.relative(ROOT, reportPath) }));
  try {
    const runs = await Promise.all(Array.from({ length: options.events }, (_, index) => new Promise((resolve) => {
      const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
      children.add(child);
      const outputPath = path.join(ROOT, `logs/beta-rehearsal-${runId}-event-${index + 1}.log`);
      const output = fs.createWriteStream(outputPath, { mode: 0o600 });
      const event = { event: index + 1, log: path.relative(ROOT, outputPath), report: null, manifest: null, rounds: [] };
      let pending = '';
      child.stdout.on('data', (chunk) => {
        output.write(chunk);
        pending += chunk.toString();
        const lines = pending.split(/\r?\n/);
        pending = lines.pop();
        for (const line of lines) {
          let message;
          try { message = JSON.parse(line); } catch { continue; }
          console.log(JSON.stringify({ event: index + 1, ...message }));
          if (message.phase === 'preparing') {
            event.report = message.report;
            event.manifest = message.manifest;
          }
          if (message.phase === 'round_started' || message.phase === 'round_completed') event.rounds.push(message);
        }
      });
      child.stderr.on('data', (chunk) => output.write(chunk));
      child.once('error', (error) => { event.error = error.message; });
      child.once('close', (code, signal) => {
        children.delete(child);
        output.end();
        event.exitCode = code;
        event.signal = signal;
        if (event.report) {
          try { event.result = JSON.parse(fs.readFileSync(path.join(ROOT, event.report), 'utf8')); }
          catch { event.error ||= 'Missing or unreadable event report'; }
        }
        resolve(event);
      });
    })));
    const openingWindows = runs.map((run) => ({
      start: Date.parse(run.rounds.find((item) => item.phase === 'round_started' && item.round === 1)?.at),
      end: Date.parse(run.rounds.find((item) => item.phase === 'round_completed' && item.round === 1)?.at),
    }));
    const overlapMs = openingWindows.every((item) => Number.isFinite(item.start) && Number.isFinite(item.end))
      ? Math.max(0, Math.min(...openingWindows.map((item) => item.end)) - Math.max(...openingWindows.map((item) => item.start))) : 0;
    const passed = !interrupted && runs.every((run) => run.exitCode === 0 && run.result?.status === 'passed'
      && run.result?.cleanup?.complete) && (options.events === 1 || overlapMs > 0);
    const sum = (field) => runs.reduce((total, run) => total + (run.result?.final?.[field] || 0), 0);
    const report = { status: passed ? 'passed' : 'failed', interrupted,
      startedAt: new Date(startedAt).toISOString(), elapsedMs: Date.now() - startedAt,
      scenario: { events: options.events, clientsPerEvent: options.size, automatedClients: options.events * options.size,
        realHumanClients: 0, matchmaking: options.matchmaking, reconnect: options.reconnect,
        scenarioTimeoutMs: options.timeoutMs, maxTotalClients: 128, maxEvents: 2 },
      openingRoundOverlapMs: overlapMs,
      completedTournaments: runs.filter((run) => run.result?.final?.status === 'completed').length,
      completedBracketMatches: sum('completedBracketMatches'),
      durableHistoryRows: sum('durableHistoryRows'), uniqueRuntimes: sum('uniqueRuntimes'),
      recoveries: runs.flatMap((run) => run.result?.recoveries || []),
      cleanupComplete: runs.every((run) => run.result?.cleanup?.complete),
      limitations: ['Synthetic SDK clients on loopback; no rendered browser or real mobile network.',
        'Three synthetic questions per BO1 game; no sustained capacity or human return-rate claim.',
        'Reconnect explicitly opens a fresh SDK socket and rejoins; browser automatic reconnect is separately tested.'],
      runs };
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ phase: 'beta_rehearsal_completed', status: report.status,
      report: path.relative(ROOT, reportPath), completedTournaments: report.completedTournaments,
      openingRoundOverlapMs: overlapMs, cleanupComplete: report.cleanupComplete }));
    if (!passed) process.exitCode = 1;
  } finally {
    clearTimeout(watchdog);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
