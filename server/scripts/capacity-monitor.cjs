#!/usr/bin/env node
// Read-only, bounded telemetry for the isolated capacity stack. No tokens/payloads.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { Client } = require('pg');
const exec = promisify(execFile);
const output = path.resolve(process.argv[2] || 'logs/capacity/monitor.jsonl');
const seconds = Number(process.argv[3] || 1800);
const nativeWindows = process.argv.includes('--native-windows');
const metricsPort = nativeWindows ? 19110 : 19100;
const containers = nativeWindows ? ['beneficial-knowledge-capacity-postgres']
  : ['beneficial-knowledge-capacity-nakama', 'beneficial-knowledge-capacity-postgres'];
if (!Number.isFinite(seconds) || seconds < 5 || seconds > 7200) throw Error('Monitor duration must be 5..7200 seconds');
const db = new Client({ connectionString: 'postgresql://postgres:loadtest-local@127.0.0.1:55439/nakama', query_timeout: 4000, statement_timeout: 3500 });
let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
process.on('SIGINT', () => { stopping = true; });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  await db.connect();
  try {
    if ((await db.query("SELECT 1 FROM local_capacity_guard WHERE stack_id='beneficial-knowledge-capacity-2026-09-23'")).rowCount !== 1) throw Error('Capacity marker absent');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const counterNames = ['calls', 'total_exec_time', 'rows', 'shared_blks_hit', 'shared_blks_read', 'blk_read_time', 'blk_write_time'];
    const databaseFilter = 'WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())';
    const baseline = new Map((await db.query(`SELECT queryid::text,${counterNames.join(',')} FROM pg_stat_statements ${databaseFilter}`))
      .rows.map(row => [row.queryid, row]));
    const deadline = Date.now() + seconds * 1000;
    while (!stopping && Date.now() < deadline) {
      const start = Date.now();
      const row = { at: new Date().toISOString(), runtimeTarget: nativeWindows ? 'native_windows' : 'docker_wsl',
        hostFreeBytes: os.freemem(), hostLoad: os.loadavg() };
      const tasks = await Promise.allSettled([
        fetch(`http://127.0.0.1:${metricsPort}/metrics`, { signal: AbortSignal.timeout(4000) }).then(r => { if (!r.ok) throw Error('metrics HTTP ' + r.status); return r.text(); }),
        exec('docker', ['stats', '--no-stream', '--format', '{{json .}}', ...containers], { timeout: 4500 }),
        db.query("SELECT state,wait_event_type,wait_event,count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() GROUP BY state,wait_event_type,wait_event")
      ]);
      row.metrics = tasks[0].status === 'fulfilled' ? tasks[0].value.split('\n').filter(line => /^(nakama_|process_resident_memory_bytes|go_goroutines|go_memstats_(heap_|next_gc|last_gc_time|gc_cpu_fraction))/.test(line)) : { error: String(tasks[0].reason) };
      row.containers = tasks[1].status === 'fulfilled' ? tasks[1].value.stdout.trim().split('\n').map(line => JSON.parse(line)) : { error: String(tasks[1].reason) };
      row.database = tasks[2].status === 'fulfilled' ? tasks[2].value.rows : { error: String(tasks[2].reason) };
      fs.appendFileSync(output, JSON.stringify(row) + '\n');
      await delay(Math.max(50, 5000 - (Date.now() - start)));
    }
    const queries = await db.query(`SELECT queryid::text,${counterNames.join(',')},left(query,700) AS query FROM pg_stat_statements ${databaseFilter}`);
    const deltas = queries.rows.map(row => {
      const old = baseline.get(row.queryid) || {};
      const result = { queryid: row.queryid, query: row.query, scope: 'monitor_interval' };
      for (const name of counterNames) result[name] = Number(row[name]) - Number(old[name] || 0);
      result.mean_exec_time = result.calls > 0 ? result.total_exec_time / result.calls : 0;
      return result;
    }).filter(row => row.calls > 0 && row.total_exec_time >= 0)
      .sort((a, b) => b.total_exec_time - a.total_exec_time).slice(0, 30);
    fs.writeFileSync(output.replace(/\.jsonl$/, '') + '-queries.json', JSON.stringify(deltas, null, 2) + '\n');
  } finally { await db.end(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
