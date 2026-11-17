const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const url = process.env.ADMIN_WORKSPACE_DATABASE_URL;

test('bulk question writes keep exact row history while advancing each bank once', { skip: !url }, async t => {
  const db = new Client({ connectionString: url });
  await db.connect();
  await db.query('BEGIN');
  t.after(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  const category = 'bulk_trigger_' + randomUUID().slice(0, 8);
  const actor = randomUUID();
  await db.query('INSERT INTO users(id,username) VALUES($1,$2)', [actor, 'bulk_' + actor]);
  await db.query("INSERT INTO categories(category_key,name) VALUES($1,'Bulk trigger fixture')", [category]);

  await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    SELECT $1,'easy','Bulk question '||n,'["A","B"]',0 FROM generate_series(1,120) n`, [category]);
  const ids = (await db.query('SELECT id FROM questions WHERE category=$1', [category])).rows.map(row => row.id);
  const bankRevision = async () => Number(
    (await db.query('SELECT revision FROM question_bank_revisions WHERE category=$1', [category])).rows[0].revision
  );
  const revisionCount = async () => Number(
    (await db.query('SELECT count(*) n FROM question_revisions WHERE question_id=ANY($1::uuid[])', [ids])).rows[0].n
  );

  assert.equal(await bankRevision(), 1, 'one statement advances the category token once');
  assert.equal(await revisionCount(), 120, 'each inserted question retains its initial content revision');

  await db.query('UPDATE questions SET times_shown=times_shown+1 WHERE category=$1', [category]);
  assert.equal(await bankRevision(), 1, 'analytics-only writes do not invalidate the bank');
  assert.equal(await revisionCount(), 120);

  await db.query("UPDATE questions SET explanation='Bulk edit' WHERE category=$1", [category]);
  assert.equal(await bankRevision(), 2, 'one editorial statement advances the bank once');
  assert.equal(await revisionCount(), 240, 'every edited question retains its new content revision');

  const operation = randomUUID();
  await db.query(`SELECT set_config('quizzy.admin_actor',$1,true),
    set_config('quizzy.admin_operation',$2,true),
    set_config('quizzy.admin_action','bulk_delete_questions',true),
    set_config('quizzy.admin_step','1',true)`, [actor, operation]);
  await db.query('UPDATE questions SET is_active=false WHERE category=$1', [category]);

  assert.equal(await bankRevision(), 3);
  assert.equal(Number((await db.query(
    "SELECT count(*) n FROM admin_audit_log WHERE metadata->>'operationId'=$1", [operation]
  )).rows[0].n), 120, 'the set-based audit preserves one exact row per question');
});
