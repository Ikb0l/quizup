const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const url = process.env.TOPIC_DELETION_SQL_URL;

test('topic-wide deletion is scoped, atomic, audited and retryable on PostgreSQL', { skip: !url }, async t => {
  const target = new URL(url);
  assert.equal(target.hostname, '127.0.0.1');
  assert.match(target.pathname, /^\/capacity_.*verify/);
  const db = new Client({ connectionString: url }); await db.connect(); await db.query('BEGIN');
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  const actor = randomUUID(), root = 'delete_' + randomUUID().slice(0, 8), child = root + '_child', other = root + '_other';
  await db.query('INSERT INTO users(id,username) VALUES($1,$2)', [actor, actor]);
  await db.query("INSERT INTO categories(category_key,name) VALUES($1,'Science'),($2,'Other')", [root, other]);
  await db.query("INSERT INTO categories(category_key,name,parent_id) SELECT $1,'Physics',id FROM categories WHERE category_key=$2", [child, root]);
  await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    SELECT $1,'easy','Question '||i,'["A","B"]',0 FROM generate_series(1,2501) i`, [root]);
  await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    VALUES($1,'easy','Child question','["A","B"]',0),($2,'easy','Other question','["A","B"]',0)`, [child, other]);
  await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index,is_active)
    VALUES($1,'easy','Already inactive','["A","B"]',0,false)`, [root]);
  const review = async (descendants = false) => (await db.query('SELECT preview_topic_question_deletion($1,$2) AS data', [root, descendants])).rows[0].data;
  const statement = 'SELECT delete_topic_questions($1,$2,$3,$4,$5)::text AS data';
  const execute = async (r, op = randomUUID(), confirmation = r.name) => {
    const receipt = (await db.query('SELECT execute_admin_mutation($1,42,$2,1,$3,$4,$5::jsonb,true,NULL) AS result',
      [actor, op, 'delete_topic_questions', statement, JSON.stringify([actor, root, r.includeSubtopics, r.revision, confirmation])])).rows[0].result;
    return JSON.parse(receipt.rows[0].data);
  };
  async function reject(fn, pattern) {
    await db.query('SAVEPOINT expected_failure'); await assert.rejects(fn, pattern);
    await db.query('ROLLBACK TO SAVEPOINT expected_failure'); await db.query('RELEASE SAVEPOINT expected_failure');
  }
  let current;
  await t.test('preview counts all pages and only includes descendants when requested', async () => {
    current = await review(); assert.equal(current.activeCount, 2501); assert.equal(current.inactiveCount, 1);
    assert.equal(current.topics.length, 1); assert.equal((await review(true)).activeCount, 2502);
    await reject(() => db.query('SELECT preview_topic_question_deletion($1,false)', ['missing']), /Topic not found/);
  });
  await t.test('wrong confirmation and stale question or category reviews perform no deletion', async () => {
    await reject(() => execute(current, randomUUID(), 'Wrong topic'), /Type the topic name/);
    await db.query("UPDATE questions SET times_shown=times_shown+1 WHERE category=$1", [root]);
    assert.equal((await review()).revision, current.revision, 'gameplay counters must not invalidate review');
    await db.query("UPDATE questions SET explanation='Edited' WHERE category=$1 AND question_text='Question 1'", [root]);
    await reject(() => execute(current), /EDIT_CONFLICT/);
    current = await review(true);
    await db.query('UPDATE categories SET parent_id=NULL WHERE category_key=$1', [child]);
    await reject(() => execute(current), /EDIT_CONFLICT/);
    await db.query('UPDATE categories SET parent_id=(SELECT id FROM categories WHERE category_key=$1) WHERE category_key=$2', [root, child]);
    assert.equal((await review()).activeCount, 2501);
  });
  await t.test('one transaction deletes 2,501 questions, retains history and audits every affected row', async () => {
    current = await review();
    const operation = randomUUID();
    const result = await execute(current, operation); assert.equal(result.deletedCount, 2501);
    assert.equal((await review()).activeCount, 0);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM questions WHERE category=$1', [root])).rows[0].n, 2502);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM questions WHERE category=ANY($1) AND is_active', [[child, other]])).rows[0].n, 2);
    assert.equal((await db.query("SELECT count(*)::int AS n FROM admin_audit_log WHERE metadata->>'operationId'=$1", [operation])).rows[0].n, 2501);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM question_revisions WHERE question_id IN (SELECT id FROM questions WHERE category=$1) AND revision>1', [root])).rows[0].n >= 2501, true);
    await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index) VALUES($1,'easy','Replacement','["A","B"]',0)`, [root]);
    assert.deepEqual(await execute(current, operation), result, 'retry must return the receipt before checking the now-changed bank');
    assert.equal((await review()).activeCount, 1, 'retry must not delete replacement questions');
  });
  await t.test('explicit subtree deletion keeps other topics and old inactive revisions untouched', async () => {
    const inactive = (await db.query('SELECT revision FROM questions WHERE category=$1 AND question_text=$2', [root, 'Already inactive'])).rows[0].revision;
    assert.equal((await execute(await review(true))).deletedCount, 2);
    assert.equal((await review(true)).activeCount, 0);
    assert.equal((await db.query('SELECT is_active FROM questions WHERE category=$1', [other])).rows[0].is_active, true);
    assert.equal((await db.query('SELECT revision FROM questions WHERE category=$1 AND question_text=$2', [root, 'Already inactive'])).rows[0].revision, inactive);
  });
});
