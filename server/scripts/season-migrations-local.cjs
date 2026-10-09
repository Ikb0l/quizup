#!/usr/bin/env node
// Native PostgreSQL 15/Nakama rehearsal on an explicitly isolated local cluster.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { migrate, migrationFiles } = require('./migration-library.cjs');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'logs/season-implementation-20261007');
const config = { host: '127.0.0.1', port: 55439, user: 'season_test' };
const nakama = '/tmp/bk-nakama-3.21.1/nakama';
const pgBin = '/tmp/quizup-season-pg15/install/bin';
const suffix = randomUUID().replaceAll('-', '');
const upgradeName = 'capacity_season_upgrade_' + suffix;
const restoreName = 'capacity_season_restore_' + suffix;
const report = { passed: false, runtime: 'Nakama 3.21.1', database: 'PostgreSQL 15.13', syntheticOnly: true };
const created = []; const connections = [];
async function connect(database) {
  const client = new Client({ ...config, database }); await client.connect(); connections.push(client); return client;
}
async function snapshot(client) {
  const data = {};
  for (const table of ['users', 'storage', 'season_rankings', 'progression_accounts', 'accepted_match_results']) {
    data[table] = (await client.query('SELECT row_to_json(t) value FROM ' + table + ' t ORDER BY row_to_json(t)::text')).rows;
  }
  data.seasons = (await client.query('SELECT id,season_number,name,start_date,end_date,is_active,rewards_distributed,reward_config,created_at FROM seasons ORDER BY id')).rows;
  return data;
}
async function main() {
  const guard = await connect('capacity_seasons_test');
  assert.equal((await guard.query("SELECT count(*)::int n FROM local_beta_rehearsal_guard WHERE stack_id='beneficial-knowledge-beta-2026-09-13'")).rows[0].n, 1);
  await guard.query('CREATE DATABASE ' + upgradeName); created.push(upgradeName);
  execFileSync(nakama, ['migrate', 'up', '--database.address', 'season_test@127.0.0.1:55439/' + upgradeName], { stdio: 'pipe', timeout: 30000 });
  const client = await connect(upgradeName);
  const files = migrationFiles(path.join(root, 'server/migrations'));
  await migrate(client, files.filter(file => Number(file.name.slice(0, 3)) < 120));
  const user = randomUUID(), season = randomUUID();
  await client.query('INSERT INTO users(id,username) VALUES($1,$2)', [user, 'season_upgrade_fixture']);
  await client.query("INSERT INTO storage(collection,key,user_id,value,version) VALUES('player','stats',$1,'{\"mmr\":1430,\"wins\":7}', 'fixture-v1')", [user]);
  await client.query("INSERT INTO seasons(id,season_number,name,start_date,end_date,rewards_distributed) VALUES($1,71,'Legacy season fixture',now()-interval '10 days',now()-interval '1 day',true)", [season]);
  await client.query("INSERT INTO season_rankings(season_id,user_id,mmr,peak_mmr,games_played,wins,losses,final_rank,reward_tier) VALUES($1,$2,1430,1500,12,7,5,1,'diamond')", [season, user]);
  await client.query("INSERT INTO progression_accounts(epoch_id,user_id,xp,revision,counters,preferences) SELECT epoch_id,$1,4321,7,'{\"games\":12}','{\"showPublicProgression\":false,\"topicProgressVisibility\":\"private\",\"achievementCollectionVisibility\":\"private\",\"celebrationsEnabled\":true,\"achievementNotifications\":false}' FROM progression_control", [user]);
  await client.query("INSERT INTO accepted_match_results(match_id,input,result,completed) VALUES('pre-season-fixture','{\"fixture\":true}','{\"mmrDelta\":30}',true)");
  const before = await snapshot(client);
  report.upgrade = await migrate(client, files);
  assert.deepEqual(await snapshot(client), before);
  assert.deepEqual((await client.query('SELECT schema_version,lifecycle FROM seasons WHERE id=$1', [season])).rows[0], { schema_version: 0, lifecycle: 'archived' });
  const control = (await client.query('SELECT * FROM season_control')).rows[0];
  for (const flag of ['admissions_enabled', 'application_enabled', 'grants_enabled', 'delivery_enabled', 'ui_enabled', 'publication_enabled']) assert.equal(control[flag], false);
  assert.equal((await migrate(client, files)).applied, 0);
  await migrate(client, files, { check: true });
  report.preserved = Object.fromEntries(Object.entries(before).map(([key, rows]) => [key, rows.length]));
  const dump = path.join(output, 'synthetic-upgrade-backup.dump');
  execFileSync(path.join(pgBin, 'pg_dump'), ['-h', config.host, '-p', String(config.port), '-U', config.user, '-Fc', '-f', dump, upgradeName], { stdio: 'pipe', timeout: 30000 });
  await guard.query('CREATE DATABASE ' + restoreName); created.push(restoreName);
  execFileSync(path.join(pgBin, 'pg_restore'), ['-h', config.host, '-p', String(config.port), '-U', config.user, '--exit-on-error', '-d', restoreName, dump], { stdio: 'pipe', timeout: 30000 });
  const restored = await connect(restoreName);
  assert.deepEqual(await snapshot(restored), before);
  await migrate(restored, files, { check: true });
  report.restore = { passed: true, dumpBytes: fs.statSync(dump).size, checksumsVerified: true };
  report.passed = true;
}
if (!process.argv.includes('--run')) console.log('No changes made. Use --run on the guarded local season PostgreSQL cluster at 127.0.0.1:55439.');
else main().catch(error => { report.error = String(error); process.exitCode = 1; }).finally(async () => {
  for (const client of connections) await client.end();
  const cleaner = new Client({ ...config, database: 'capacity_seasons_test' }); await cleaner.connect();
  for (const database of created) await cleaner.query('DROP DATABASE ' + database);
  await cleaner.end();
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'migration-upgrade-restore.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
});
