const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync, existsSync } = require('node:fs');
const { Pool } = require('pg');

exports.chatFixture = async (t, migrations) => {
  const directory = __dirname + '/../../../migrations/';
  for (const file of migrations) assert.ok(existsSync(directory + file), 'Required chat migration: ' + file);
  const [container] = JSON.parse(execFileSync('docker', ['inspect', 'beneficial-knowledge-wsl-postgres'], { encoding: 'utf8' }));
  const env = Object.fromEntries(container.Config.Env.map(v => [v.slice(0, v.indexOf('=')), v.slice(v.indexOf('=') + 1)]));
  const schema = 'chat_qa_' + randomUUID().replaceAll('-', '');
  const pool = new Pool({ host: '127.0.0.1', port: 5433, database: env.POSTGRES_DB, user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD, max: 8, options: '-c search_path=' + schema + ',public' });
  t.after(async () => { await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await pool.end(); });
  await pool.query('CREATE SCHEMA ' + schema);
  await pool.query('CREATE TABLE users(id uuid PRIMARY KEY, username text, display_name text, avatar_url text, disable_time timestamptz)');
  await pool.query('CREATE TABLE blocked_users(user_id uuid, blocked_user_id uuid, PRIMARY KEY(user_id,blocked_user_id))');
  await pool.query('CREATE TABLE user_edge(source_id uuid, destination_id uuid, state int, PRIMARY KEY(source_id,destination_id))');
  for (const file of ['054_player_follows.sql', '055_direct_chat.sql', '056_direct_chat_message_actions.sql', '057_direct_chat_management.sql', ...migrations])
    await pool.query(readFileSync(directory + file, 'utf8'));
  const me = randomUUID(), peer = randomUUID(), outsider = randomUUID();
  await pool.query("INSERT INTO users(id,username) VALUES($1,'Me'),($2,'Friend'),($3,'Outsider')", [me, peer, outsider]);
  await pool.query('INSERT INTO user_edge VALUES($1,$2,0),($2,$1,0)', [me, peer]);
  const send = async (owner, target, body, reply = null, requestId = randomUUID()) =>
    (await pool.query('SELECT send_direct_message($1,$2,$3,$4,$5) AS result', [owner, target, requestId, body, reply])).rows[0].result;
  const summary = async (owner = me, target = peer) => (await pool.query('SELECT direct_chat_summary(c,$1) AS result FROM direct_conversations c WHERE user_low=LEAST($1::uuid,$2::uuid) AND user_high=GREATEST($1::uuid,$2::uuid)', [owner, target])).rows[0]?.result;
  const invoke = async (fn, owner, payload = {}, preferences = {}) => {
    const results = [], notifications = [];
    for (;;) {
      let index = 0, pending;
      const execute = (sql, params = []) => {
        const current = index++;
        if (results[current]) { assert.equal(sql, results[current].sql); return results[current].rows; }
        pending = { sql, params }; throw pending;
      };
      try { return JSON.parse(fn({ userId: owner }, { warn() {} }, { sqlQuery: execute, storageRead: () => [{ value: preferences }], notificationSend: (...args) => notifications.push(args) }, JSON.stringify(payload))); }
      catch (error) { if (!pending || error !== pending) throw error; results.push({ ...pending, rows: (await pool.query(pending.sql, pending.params)).rows }); }
    }
  };
  return { pool, me, peer, outsider, send, summary, invoke };
};
