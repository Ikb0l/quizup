const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { ensureRuntimeControlDefaults } = require('../../build/main/runtime-control-defaults');

const definitions = {
  season_control: '120_season_domain.sql',
  season_competition_slot: '120_season_domain.sql',
  fair_play_worker: '169_fair_play.sql',
  ranked_reset_control: '097_ranked_reset_epoch.sql',
  analytics_pipeline_state: '094_analytics_ingestion.sql',
  tournament_operations_heartbeat: '145_tournament_operations.sql',
  ai_generation_settings: '026_ai_question_generation.sql',
  season_worker_stages: '193_season_worker_health.sql',
};
const workerStages = ['championships', 'delivery', 'recurrence', 'reminders', 'settlement'];
const sql = fs.readFileSync(path.join(__dirname, '../../seeds/runtime-control-defaults.sql'), 'utf8');

test('runtime control bootstrap propagates database failures instead of starting an incomplete service', () => {
  assert.throws(() => ensureRuntimeControlDefaults({ sqlExec() { throw Error('database unavailable'); } }), /database unavailable/);
});

test('PostgreSQL restores missing control rows and preserves every existing field across repeat starts',
  { skip: !process.env.RUNTIME_DEFAULTS_TEST_DATABASE_URL }, async () => {
    const uri = new URL(process.env.RUNTIME_DEFAULTS_TEST_DATABASE_URL);
    assert.ok(['127.0.0.1', 'localhost'].includes(uri.hostname), 'Only local disposable databases are allowed');
    assert.match(uri.pathname, /^\/runtime_defaults_[a-z0-9_]*test$/);
    const db = new Client({ connectionString: uri.toString() });
    const schema = 'runtime_defaults_' + randomUUID().replaceAll('-', '');
    await db.connect();
    try {
      await db.query('CREATE SCHEMA ' + schema);
      await db.query('SET search_path TO ' + schema + ',public');
      for (const [table, file] of Object.entries(definitions)) {
        const migration = fs.readFileSync(path.join(__dirname, '../../migrations', file), 'utf8');
        const ddl = migration.match(new RegExp('CREATE TABLE(?: IF NOT EXISTS)? ' + table + '\\s*\\([\\s\\S]*?\\);', 'i'));
        assert.ok(ddl, 'Use the actual migration definition for ' + table);
        await db.query(ddl[0]);
      }
      const commands = [];
      ensureRuntimeControlDefaults({ sqlExec(statement) { commands.push(statement); } });
      assert.equal(commands.length, Object.keys(definitions).length);
      for (const statement of commands) await db.query(statement);
      for (const table of Object.keys(definitions)) {
        assert.equal((await db.query('SELECT count(*)::int AS n FROM ' + table)).rows[0].n,
          table === 'season_worker_stages' ? workerStages.length : 1, table);
      }
      const freshStages = (await db.query('SELECT * FROM season_worker_stages ORDER BY stage')).rows;
      assert.deepEqual(freshStages, workerStages.map(stage => ({ stage, attempted_at: null, succeeded_at: null, last_error: null })),
        'Fresh worker stages must not contain production health or error history');
      const season = (await db.query('SELECT * FROM season_control')).rows[0];
      for (const name of ['admissions_enabled', 'application_enabled', 'grants_enabled', 'delivery_enabled', 'ui_enabled', 'publication_enabled']) assert.equal(season[name], false);
      const ai = (await db.query('SELECT settings FROM ai_generation_settings')).rows[0].settings;
      assert.equal(ai.enabled, false);
      assert.equal(ai.killSwitch, true);
      assert.equal((await db.query('SELECT active FROM ranked_reset_control')).rows[0].active, false);

      await db.query("UPDATE season_control SET revision=19, admissions_enabled=true, worker_heartbeat_at='2001-02-03Z'");
      await db.query("UPDATE season_competition_slot SET updated_at='2001-02-03Z'");
      await db.query("UPDATE fair_play_worker SET last_error='preserve review state', lease_until='2099-02-03Z', lease_token=gen_random_uuid(), backfill_after_id='cursor'");
      await db.query('UPDATE ranked_reset_control SET epoch=17, active=true, job_id=gen_random_uuid(), history_cutoff_ms=123');
      await db.query("UPDATE analytics_pipeline_state SET coverage_start_at='2001-02-03Z', coverage_start_date='2001-02-03', last_error='preserve coverage'");
      await db.query("UPDATE tournament_operations_heartbeat SET last_seen_at='2001-02-03Z'");
      await db.query("UPDATE ai_generation_settings SET settings='{\"enabled\":false,\"dailyBudgetUsd\":0.25}', updated_by=gen_random_uuid()");
      await db.query("UPDATE season_worker_stages SET attempted_at='2001-02-03Z', succeeded_at='2001-02-02Z', last_error='preserve stage diagnostic' WHERE stage='settlement'");
      await db.query("UPDATE season_worker_stages SET attempted_at='2002-03-04Z', succeeded_at='2002-03-04Z' WHERE stage='delivery'");
      async function snapshot() {
        const result = {};
        for (const table of Object.keys(definitions)) result[table] = (await db.query('SELECT to_jsonb(t) AS value FROM ' + table + ' t ORDER BY to_jsonb(t)::text')).rows;
        return result;
      }
      const configured = await snapshot();
      await db.query(sql); // The portable restore consumes this same SQL file.
      for (const statement of commands) await db.query(statement);
      assert.deepEqual(await snapshot(), configured, 'Repeat restore/start must preserve all existing state');
      await db.query('DELETE FROM fair_play_worker');
      await db.query(sql);
      const repaired = await snapshot();
      assert.equal(repaired.fair_play_worker.length, 1);
      for (const table of Object.keys(definitions).filter(table => table !== 'fair_play_worker')) assert.deepEqual(repaired[table], configured[table], table);
      await db.query("DELETE FROM season_worker_stages WHERE stage='recurrence'");
      for (const statement of commands) await db.query(statement);
      assert.deepEqual(await snapshot(), repaired,
        'Runtime restart must repair a missing worker stage while preserving every existing diagnostic and control value');
    } finally {
      await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await db.end();
    }
  });
