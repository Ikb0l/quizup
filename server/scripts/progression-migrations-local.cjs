#!/usr/bin/env node
// Rehearse the complete application migration chain in a disposable database.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Client } = require('../node_modules/pg');
const assert = require('node:assert/strict');
const ROOT = path.resolve(__dirname, '../..');
if (!process.argv.includes('--run')) { console.log('Use --run for a disposable database on isolated beta PostgreSQL 5443.'); process.exit(0); }
const env = Object.fromEntries(fs.readFileSync(path.join(ROOT, 'logs/beta-local.env'), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z_]+=/.test(line)).map(line => { const i=line.indexOf('='); return [line.slice(0,i),line.slice(i+1).replace(/^(['"])(.*)\1$/, '$2')]; }));
const config = { host: '127.0.0.1', port: 5443, database: 'nakama', user: 'postgres', password: env.POSTGRES_PASSWORD };
const name = 'progression_fresh_' + randomUUID().replace(/-/g, '');
const guard = new Client(config); let fresh; let created = false;
const report = { database: 'disposable isolated database', migrations: [], passed: false };
(async () => {
  await guard.connect();
  assert.equal((await guard.query("SELECT 1 FROM local_beta_rehearsal_guard WHERE stack_id='beneficial-knowledge-beta-2026-09-13'")).rowCount, 1);
  await guard.query('CREATE DATABASE ' + name); created = true;
  try {
    execFileSync('docker', ['exec', 'beneficial-knowledge-beta-nakama', '/nakama/nakama', 'migrate', 'up',
      '--database.address', 'postgres:' + env.POSTGRES_PASSWORD + '@postgres:5432/' + name], { stdio: 'ignore', timeout: 30000 });
  } catch (_) { throw new Error('Disposable database core schema migration failed'); }
  fresh = new Client({ ...config, database: name, statement_timeout: 30000 }); await fresh.connect();
  for (const file of fs.readdirSync(path.join(ROOT, 'server/migrations')).filter(file => /^\d+_.+\.sql$/.test(file)).sort()) {
    try { await fresh.query(fs.readFileSync(path.join(ROOT, 'server/migrations', file), 'utf8')); }
    catch (error) { throw new Error(file + ': ' + error.message); }
    report.migrations.push(file);
  }
  const control = (await fresh.query('SELECT * FROM progression_control WHERE singleton')).rows[0];
  for (const flag of ['capture_enabled', 'apply_enabled', 'ui_enabled', 'notifications_enabled']) assert.equal(control[flag], false);
  assert.equal((await fresh.query('SELECT count(*)::int count FROM progression_sources')).rows[0].count, 0);
  const catalogue = (await fresh.query('SELECT catalogue FROM progression_releases WHERE rules_version=$1 AND catalogue_version=$2', [control.rules_version, control.catalogue_version])).rows[0].catalogue;
  assert.equal(catalogue.achievements.length, 30);
  assert.ok(catalogue.milestones.some(m => m.scope === 'overall' && m.level === 100 && m.rewardIds.includes('centennial')));
  assert.equal((await fresh.query('SELECT count(*)::int count FROM progression_topic_identity')).rows[0].count,
    (await fresh.query('SELECT count(*)::int count FROM categories')).rows[0].count);
  // Reapplying the additive feature migrations must preserve a valid installation.
  for (const file of report.migrations.filter(file => /^06[0-4]_/.test(file))) await fresh.query(fs.readFileSync(path.join(ROOT, 'server/migrations', file), 'utf8'));
  report.passed = true;
})().catch(error => { report.error = error.message; process.exitCode = 1; }).finally(async () => {
  if (fresh) await fresh.end();
  if (created) await guard.query('DROP DATABASE ' + name).catch(() => { report.cleanupPending = name; process.exitCode = 1; });
  await guard.end();
  fs.writeFileSync(path.join(ROOT, 'logs/progression-migrations.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
});
