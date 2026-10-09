const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { Client } = require('pg');
const url = process.env.MIGRATION_TEST_DATABASE_URL;

test('5,000-question imports finish, replay safely and find inactive duplicates in a large bank', { skip: !url, timeout: 120000 }, async t => {
  const target = new URL(url);
  assert.equal(target.hostname, '127.0.0.1');
  assert.match(target.pathname, /^\/(runtime_ci|admin_verify|admin_test)$/);
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  await db.query('BEGIN');
  await db.query("SET LOCAL statement_timeout='60000ms'");
  const actor = randomUUID(), topic = 'import_' + randomUUID().slice(0, 8), id = randomUUID();
  await db.query('INSERT INTO users(id,username) VALUES($1,$2)', [actor, actor]);
  await db.query("INSERT INTO categories(category_key,name) VALUES($1,'Large import test')", [topic]);
  await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index,is_active)
    SELECT $1,'easy','Existing inactive question '||n,'["Yes","No"]',0,false FROM generate_series(1,40000)n`, [topic]);
  await db.query('ANALYZE questions');
  const content = n => ({ category: topic, difficulty: 'easy', questionType: 'mcq', questionText: 'Uploaded question ' + n,
    options: ['Yes', 'No'], correctIndex: 0, explanation: 'Yes.', sourceReference: '', passageText: '', image: null,
    familyKey: '', learningObjective: '', optionOrder: 'shuffle', isActive: true });
  await db.query("INSERT INTO admin_question_imports(id,owner_id,name,source_hash,expected_rows) VALUES($1,$2,'5000.json',$3,5000)", [id, actor, 'a'.repeat(64)]);
  let job;
  for (let offset = 0; offset < 5000; offset += 50) {
    const batch = Array.from({ length: 50 }, (_, i) => ({ row: offset + i + 1, content: content(offset + i), error: null }));
    job = (await db.query('SELECT append_question_import_rows($1,$2,$3::jsonb) AS job', [actor, id, JSON.stringify(batch)])).rows[0].job;
    if (offset === 0) {
      const replay = (await db.query('SELECT append_question_import_rows($1,$2,$3::jsonb) AS job', [actor, id, JSON.stringify(batch)])).rows[0].job;
      assert.equal(replay.received_rows, 50);
    }
  }
  assert.equal(job.status, 'ready'); assert.equal(job.valid_rows, 5000);
  // The optional comparison runs alone: dropping an index takes a table lock
  // and must not block the other runtime integration tests in concurrent CI.
  let baselineMs, baselineTimedOut;
  if (process.env.IMPORT_BASELINE_BENCHMARK === '1') {
    await db.query('SAVEPOINT unindexed');
    await db.query('DROP INDEX questions_import_selection_lookup, questions_content_privacy_lookup');
    await db.query("SET LOCAL statement_timeout='10000ms'");
    const before = performance.now(); baselineTimedOut = false;
    try { await db.query('SELECT commit_question_import($1,$2,$3,false)', [actor, id, job.revision]); }
    catch (error) { if (error.code !== '57014') throw error; baselineTimedOut = true; }
    baselineMs = Math.round(performance.now() - before);
    await db.query('ROLLBACK TO SAVEPOINT unindexed');
    await db.query('RELEASE SAVEPOINT unindexed');
  }
  await db.query("SET LOCAL statement_timeout='30000ms'");
  const plan = (await db.query(`EXPLAIN (FORMAT JSON) SELECT 1 FROM questions
    WHERE category=$1 AND selection_key=question_selection_key($2::jsonb)`, [topic, JSON.stringify(content(0))])).rows;
  const nodes = [];
  const visit = node => { nodes.push(node); (node.Plans || []).forEach(visit); };
  plan.forEach(row => row['QUERY PLAN'].forEach(entry => visit(entry.Plan)));
  // PostgreSQL can also choose the newer covering privacy index. Assert the
  // bounded selection-key lookup instead of one particular index name.
  assert.ok(nodes.some(node => ['Index Scan', 'Index Only Scan', 'Bitmap Index Scan'].includes(node['Node Type'])
    && /\bselection_key\b/.test(node['Index Cond'] || '')), 'Duplicate lookup must use a selection-key index');
  const started = performance.now();
  const operation = randomUUID();
  const audited = () => db.query('SELECT execute_admin_mutation($1,123,$2,1,$3,$4,$5::jsonb,true,NULL) AS result', [actor, operation,
    'commit_question_import', 'SELECT commit_question_import($1,$2,$3,$4)::text AS data', JSON.stringify([actor, id, job.revision, false])]);
  const receipt = (await audited()).rows[0].result;
  const published = JSON.parse(receipt.rows[0].data);
  const publishMs = Math.round(performance.now() - started);
  assert.equal(published.status, 'published'); assert.equal(published.imported_rows, 5000); assert.equal(published.skipped_rows, 0);
  assert.deepEqual((await audited()).rows[0].result, receipt);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM questions WHERE bank_import_id=$1', [id])).rows[0].n, 5000);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM admin_audit_log WHERE metadata->>'operationId'=$1", [operation])).rows[0].n, 5000);
  // A second collection cannot duplicate an already uploaded question or an
  // inactive question. Replacement collections may stage their own copy.
  for (const stageOnly of [false, true]) {
    const next = randomUUID();
    await db.query("INSERT INTO admin_question_imports(id,owner_id,name,source_hash,expected_rows,metadata) VALUES($1,$2,'Duplicates.json',$3,3,$4)", [next, actor, 'b'.repeat(64), { stageOnly }]);
    const upload = [{ row: 1, content: content(0), error: null },
      { row: 2, content: { ...content(0), questionText: 'Existing inactive question 1' }, error: null },
      { row: 3, content: { ...content(0), explanation: 'Same question, another explanation.' }, error: null }];
    const staged = (await db.query('SELECT append_question_import_rows($1,$2,$3) AS job', [actor, next, JSON.stringify(upload)])).rows[0].job;
    const result = (await db.query('SELECT commit_question_import($1,$2,$3,false) AS job', [actor, next, staged.revision])).rows[0].job;
    assert.equal(result.imported_rows, stageOnly ? 2 : 0);
    assert.equal(result.skipped_rows, stageOnly ? 1 : 3);
  }
  t.diagnostic(JSON.stringify({ existingQuestions: 40000, uploadedQuestions: 5000, baselineMs, baselineTimedOut, publishMs }));
});

test('a new topic can publish 5,000 audited questions even with a cached sequential-scan plan', { skip: !url, timeout: 45000 }, async t => {
  const target = new URL(url);
  assert.equal(target.hostname, '127.0.0.1');
  assert.match(target.pathname, /^\/(runtime_ci|admin_verify|admin_test)$/);
  const db = new Client({ connectionString: url });
  await db.connect();
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  await db.query('BEGIN');
  await db.query("SET LOCAL statement_timeout='30000ms'");
  const actor = randomUUID(), id = randomUUID(), operation = randomUUID(), category = 'empty_' + randomUUID().slice(0, 8);
  await db.query('INSERT INTO users(id,username) VALUES($1,$2)', [actor, actor]);
  await db.query("INSERT INTO categories(category_key,name) VALUES($1,'New import topic')", [category]);
  await db.query(`INSERT INTO admin_question_imports(id,owner_id,name,source_hash,status,expected_rows,received_rows,valid_rows)
    VALUES($1,$2,'Empty bank.json',$3,'ready',5000,5000,5000)`, [id, actor, 'c'.repeat(64)]);
  await db.query(`INSERT INTO admin_question_import_rows(import_id,row_number,content)
    SELECT $1,n,jsonb_build_object('category',$2::text,'difficulty','easy','questionType','mcq','questionText','Empty bank question '||n,
      'options',jsonb_build_array('Yes','No'),'correctIndex',0,'explanation','Yes.','sourceReference','','passageText','',
      'image',NULL,'familyKey','','learningObjective','','optionOrder','shuffle','isActive',true) FROM generate_series(1,5000)n`, [id, category]);
  // Small banks can initially choose this plan and retain it while filling up.
  await db.query("SET LOCAL plan_cache_mode='force_generic_plan'; SET LOCAL enable_indexscan=off; SET LOCAL enable_bitmapscan=off");
  const started = performance.now();
  const receipt = (await db.query('SELECT execute_admin_mutation($1,123,$2,1,$3,$4,$5::jsonb,true,NULL) AS result', [actor, operation,
    'commit_question_import', 'SELECT commit_question_import($1,$2,$3,$4)::text AS data', JSON.stringify([actor, id, 1, false])])).rows[0].result;
  assert.equal(JSON.parse(receipt.rows[0].data).imported_rows, 5000);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM admin_audit_log WHERE metadata->>'operationId'=$1", [operation])).rows[0].n, 5000);
  t.diagnostic(JSON.stringify({ newTopic: true, questions: 5000, audited: true, publishMs: Math.round(performance.now() - started) }));
});
