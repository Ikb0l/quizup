const {withVerifiedAdmin}=require('../helpers/verified-admin.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const url = process.env.QUESTION_SELECTION_SQL_URL;

test('question selection publication and identity contracts on PostgreSQL', { skip: !url }, async t => {
  const target = new URL(url);
  assert.equal(target.hostname, '127.0.0.1'); assert.equal(target.port, '55439'); assert.match(target.pathname, /^\/capacity_.*(?:test|verify)/);
  const db = new Client({ connectionString: url }); await db.connect(); await db.query('BEGIN');
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  const installed = (await db.query("SELECT 1 FROM information_schema.columns WHERE table_name='questions' AND column_name='selection_key'")).rowCount;
  if (!installed) await db.query(fs.readFileSync(path.join(__dirname, '../../migrations/104_question_selection.sql'), 'utf8'));
  const reviewMigration = fs.readFileSync(path.join(__dirname, '../../migrations/105_question_selection_review_fixes.sql'), 'utf8');
  await db.query(reviewMigration);
  const actor = randomUUID(), topic = 'select_' + randomUUID().slice(0, 8);
  await db.query('INSERT INTO users(id,username) VALUES($1,$2)', [actor, 'editor_' + actor]);
  await db.query("INSERT INTO categories(category_key,name,questions_per_match,min_questions_required) VALUES($1,$1,2,2)", [topic]);
  const question = (text, extra = {}) => ({ category: topic, difficulty: 'medium', questionType: 'mcq', questionText: text,
    options: ['Alpha', 'Beta'], correctIndex: 0, explanation: '', sourceReference: '', passageText: '', ...extra });
  const insert = async q => (await db.query(`INSERT INTO questions(category,difficulty,question_type,question_text,options,correct_index,explanation,passage_text,image,option_order,created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [q.category,q.difficulty,q.questionType,q.questionText,JSON.stringify(q.options),q.correctIndex,q.explanation,q.passageText,q.image||null,q.optionOrder||'shuffle',actor])).rows[0];
  async function reject(sql, args, pattern) {
    await db.query('SAVEPOINT expected_failure');
    await assert.rejects(db.query(sql, args), pattern);
    await db.query('ROLLBACK TO SAVEPOINT expected_failure'); await db.query('RELEASE SAVEPOINT expected_failure');
  }
  const original = await insert(question('Which answer is correct?'));
  const other = await insert(question('Which answer comes next?'));

  await t.test('database text normalization agrees with runtime validation for every JavaScript whitespace character', async () => {
    const { validateQuestionText, validateQuestionOptions } = require('../../build/main/question-content.js');
    const whitespace = [...'\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff'];
    for (const space of whitespace) {
      const samples = [
        question(space),
        question('Blank choice', { options: ['Alpha', space] }),
        question('Duplicate choices', { options: ['Two words', 'Two' + space + 'words'] }),
        question('Valid case', { options: ['Polish', 'polish'] }),
      ];
      for (const sample of samples) {
        let valid = true;
        try { validateQuestionText(sample.questionText); validateQuestionOptions(sample.options); } catch { valid = false; }
        assert.equal((await db.query('SELECT question_selection_valid($1::jsonb) AS valid', [sample])).rows[0].valid, valid,
          'Whitespace U+' + space.charCodeAt(0).toString(16) + ': ' + sample.questionText);
      }
      const normalized = (await db.query('SELECT question_selection_text($1) AS text', [space + 'Two' + space + space + 'words' + space])).rows[0].text;
      assert.equal(normalized, 'Two words');
    }
    // These visually unusual characters are not whitespace in JavaScript.
    for (const text of ['\u0085', '\u180e', '\u200b']) {
      assert.equal((await db.query('SELECT question_selection_text($1) AS text', [text])).rows[0].text, text);
    }
  });

  await t.test('the review migration repairs existing invalid rows and preserves newly equivalent historical copies', async () => {
    await db.query('SAVEPOINT old_normalization');
    const old = fs.readFileSync(path.join(__dirname, '../../migrations/104_question_selection.sql'), 'utf8')
      .match(/CREATE FUNCTION question_selection_text[\s\S]*?\$\$;/)[0].replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION');
    await db.query(old);
    const blank = await insert(question('Legacy NBSP choice', { options: ['Alpha', '\u00a0'] }));
    const duplicate = await insert(question('Which\u00a0answer is correct?'));
    assert.equal(blank.selection_valid, true);
    assert.notEqual(duplicate.selection_key, original.selection_key);
    await db.query(reviewMigration);
    const corrected = (await db.query('SELECT selection_valid FROM questions WHERE id=$1', [blank.id])).rows[0];
    assert.equal(corrected.selection_valid, false);
    assert.equal((await db.query('SELECT selection_key FROM questions WHERE id=$1', [duplicate.id])).rows[0].selection_key, original.selection_key);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM questions WHERE id=ANY($1::uuid[])', [[blank.id, duplicate.id]])).rows[0].n, 2);
    assert.equal((await db.query("SELECT current_setting('app.restore_question_bank',true) AS flag")).rows[0].flag, 'false');
    await db.query('ROLLBACK TO SAVEPOINT old_normalization'); await db.query('RELEASE SAVEPOINT old_normalization');
  });

  await t.test('live and snapshot exports retain selection metadata through the actual SQL projection', async () => {
    const admin = require('../../build/main/admin.js');
    const q = await insert(question('Choose the second option', { optionOrder: 'fixed' }));
    await db.query("UPDATE questions SET family_key='ordered-family',learning_objective='Read positions' WHERE id=$1", [q.id]);
    const exportId = randomUUID();
    await db.query('SELECT create_question_export($1,$2,$3)', [exportId, actor, { scope: 'selected', ids: [q.id] }]);
    const ctx = { userId: actor, env: { ADMIN_TELEGRAM_IDS: '42' } };
    const logger = { info() {}, warn() {}, error() {}, debug() {} };
    for (const payload of [{ category: topic, ids: [q.id] }, { exportId }]) {
      let statement, parameters, returned = [];
      const nk = { storageRead: () => [{ value: { telegramId: 42 } }], storageWrite() {},
        storageList: () => ({ objects: [] }), sqlQuery(sql, params) {
          if (sql.startsWith('SELECT categories::text AS categories FROM admin_question_exports')) return [{ categories: '[]' }];
          if (sql.startsWith('SELECT id, revision, is_active, category')) { statement = sql; parameters = params; return returned; }
          return [];
        } };
      withVerifiedAdmin(nk, actor, 42);
      admin.rpcAdminExportQuestions(ctx, logger, nk, JSON.stringify(payload));
      returned = (await db.query(statement, parameters)).rows;
      const result = JSON.parse(admin.rpcAdminExportQuestions(ctx, logger, nk, JSON.stringify(payload)));
      assert.equal(result.questions.length, 1);
      const exported = result.questions[0];
      assert.deepEqual({ familyKey: exported.familyKey, learningObjective: exported.learningObjective, optionOrder: exported.optionOrder },
        { familyKey: 'ordered-family', learningObjective: 'Read positions', optionOrder: 'fixed' });
      assert.deepEqual(exported.options, ['Alpha', 'Beta']); assert.equal(exported.correctIndex, 0);
    }
  });

  await t.test('semantic duplicate guard covers reordered options and metadata-only differences', async () => {
    const first = (await db.query('SELECT question_selection_key($1::jsonb) AS key', [question('Which answer is correct?')])).rows[0].key;
    const variant = question('Which  answer is correct? ', { options: ['Beta', 'Alpha'], correctIndex: 1, explanation: 'A different explanation', difficulty: 'hard' });
    assert.equal((await db.query('SELECT question_selection_key($1::jsonb) AS key', [variant])).rows[0].key, first);
    await reject(`INSERT INTO questions(category,difficulty,question_text,options,correct_index,created_by)
      VALUES($1,'hard','Which  answer is correct? ','["Beta","Alpha"]',1,$2)`, [topic,actor], /DUPLICATE_QUESTION/);
    assert.notEqual((await db.query('SELECT question_selection_key($1::jsonb) AS key', [question('which answer is correct?')])).rows[0].key, first);
  });
  await t.test('different image identities and fixed option order remain distinct', async () => {
    const a = question('Identify the picture', { image: { id: randomUUID(), alt: 'Picture' } });
    const b = { ...a, image: { ...a.image, id: randomUUID() } };
    const keys = (await db.query('SELECT question_selection_key($1::jsonb) a,question_selection_key($2::jsonb) b', [a,b])).rows[0];
    assert.notEqual(keys.a, keys.b);
    const c = question('Keep choices in order', { optionOrder: 'fixed' });
    const d = { ...c, options: ['Beta','Alpha'], correctIndex: 1 };
    const ordered = (await db.query('SELECT question_selection_key($1::jsonb) a,question_selection_key($2::jsonb) b', [c,d])).rows[0];
    assert.notEqual(ordered.a, ordered.b);
  });
  await t.test('invalid active rows do not become eligible content and counters do not revise the bank', async () => {
    const invalid = await insert(question('Invalid options', { options: ['Alpha',' Alpha '] }));
    assert.equal(invalid.selection_valid, false);
    const eligible = (await db.query('SELECT id FROM tournament_eligible_questions($1,NULL)', [topic])).rows;
    assert.equal(eligible.some(q => q.id === invalid.id), false);
    const before = (await db.query('SELECT revision FROM question_bank_revisions WHERE category=$1', [topic])).rows[0].revision;
    await db.query('UPDATE questions SET times_shown=times_shown+1 WHERE id=$1', [original.id]);
    assert.equal((await db.query('SELECT revision FROM question_bank_revisions WHERE category=$1', [topic])).rows[0].revision, before);
  });

  let importId;
  await t.test('moving staged content to another topic cannot publish outside the reviewed import', async () => {
    await db.query('SAVEPOINT moved_scope');
    const id = randomUUID(), destination = topic + '_moved';
    await db.query("INSERT INTO categories(category_key,name,questions_per_match,min_questions_required) VALUES($1,$1,1,1)", [destination]);
    await db.query("INSERT INTO admin_question_imports(id,owner_id,name,source_hash,expected_rows,metadata) VALUES($1,$2,'Moved collection','source',3,'{\"stageOnly\":true}')", [id, actor]);
    const content = [1,2,3].map(n => ({ row: n, content: question('Scope question ' + n), error: null }));
    const uploaded = (await db.query('SELECT append_question_import_rows($1,$2,$3::jsonb) AS job', [actor, id, JSON.stringify(content)])).rows[0].job;
    await db.query('SELECT commit_question_import($1,$2,$3,false)', [actor, id, uploaded.revision]);
    assert.equal((await db.query('SELECT question_import_scope_changed($1) AS changed', [id])).rows[0].changed, false);
    await db.query('UPDATE questions SET category=$1 WHERE id=(SELECT id FROM questions WHERE bank_import_id=$2 ORDER BY id LIMIT 1)', [destination,id]);
    assert.equal((await db.query('SELECT question_import_scope_changed($1) AS changed', [id])).rows[0].changed, true);
    const expected = { [topic]: (await db.query('SELECT revision::text FROM question_bank_revisions WHERE category=$1', [topic])).rows[0].revision };
    const active = (await db.query('SELECT id FROM questions WHERE category=$1 AND is_active ORDER BY id', [topic])).rows;
    await reject('SELECT activate_question_import($1,$2,$3,false)', [actor,id,JSON.stringify(expected)], /Staged questions changed topics/);
    assert.deepEqual((await db.query('SELECT id FROM questions WHERE category=$1 AND is_active ORDER BY id', [topic])).rows, active);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM questions WHERE bank_import_id=$1 AND is_active', [id])).rows[0].n, 0);
    await db.query('ROLLBACK TO SAVEPOINT moved_scope'); await db.query('RELEASE SAVEPOINT moved_scope');
  });
  await t.test('staging is private, resumable, deduplicated and retains selection metadata', async () => {
    importId = randomUUID();
    await db.query(`INSERT INTO admin_question_imports(id,owner_id,name,source_hash,expected_rows,metadata)
      VALUES($1,$2,'Replacement','source',3,'{"stageOnly":true}')`, [importId,actor]);
    const content = [question('Which answer is correct?', { familyKey: 'family-one', learningObjective: 'Identify alpha', optionOrder: 'fixed' }), question('New replacement question'), question('New replacement question', { explanation: 'Changed explanation' })];
    const upload = content.map((q,i) => ({ row: i+1, content: q, error: null }));
    const uploaded = (await db.query('SELECT append_question_import_rows($1,$2,$3::jsonb) AS job', [actor,importId,JSON.stringify(upload)])).rows[0].job;
    const result = (await db.query('SELECT commit_question_import($1,$2,$3,false) AS job', [actor,importId,uploaded.revision])).rows[0].job;
    assert.equal(result.imported_rows, 2); assert.equal(result.skipped_rows, 1);
    const staged = (await db.query('SELECT * FROM questions WHERE bank_import_id=$1 ORDER BY question_text', [importId])).rows;
    assert.equal(staged.every(q => !q.is_active), true);
    const fixed = staged.find(q => q.option_order === 'fixed'); assert.equal(fixed.family_key, 'family-one'); assert.equal(fixed.learning_objective, 'Identify alpha');
    const retry = (await db.query('SELECT commit_question_import($1,$2,$3,false) AS job', [actor,importId,uploaded.revision])).rows[0].job;
    assert.equal(retry.imported_rows, 2);
  });
  await t.test('activation rejects stale previews, changes a whole bank atomically and can restore it', async () => {
    const expected = async () => ({ [topic]: (await db.query('SELECT revision::text FROM question_bank_revisions WHERE category=$1', [topic])).rows[0].revision });
    await reject('SELECT activate_question_import($1,$2,$3,false)', [actor,importId,JSON.stringify({ [topic]: '0' })], /EDIT_CONFLICT/);
    const before = (await db.query('SELECT id FROM questions WHERE category=$1 AND is_active ORDER BY id', [topic])).rows.map(q => q.id);
    const result = (await db.query('SELECT activate_question_import($1,$2,$3,false) result', [actor,importId,JSON.stringify(await expected())])).rows[0].result;
    assert.equal(result.activated, true); assert.equal(result.count, 2);
    assert.equal((await db.query('SELECT count(*) n FROM questions WHERE category=$1 AND is_active AND bank_import_id IS DISTINCT FROM $2', [topic,importId])).rows[0].n, '0');
    assert.equal((await db.query('SELECT question_text FROM questions WHERE id=$1', [original.id])).rows[0].question_text, 'Which answer is correct?');
    await db.query('SAVEPOINT edited_bank');
    await db.query("UPDATE questions SET explanation='Edited after activation' WHERE bank_import_id=$1", [importId]);
    await reject('SELECT activate_question_import($1,$2,$3,true)', [actor,importId,JSON.stringify(await expected())], /Question bank changed since activation/);
    await db.query('ROLLBACK TO SAVEPOINT edited_bank'); await db.query('RELEASE SAVEPOINT edited_bank');
    const restored = (await db.query('SELECT activate_question_import($1,$2,$3,true) result', [actor,importId,JSON.stringify(await expected())])).rows[0].result;
    assert.equal(restored.restored, true);
    assert.deepEqual((await db.query('SELECT id FROM questions WHERE category=$1 AND is_active ORDER BY id', [topic])).rows.map(q => q.id), before);
  });
  await t.test('draft publication preserves the new fields and optimistic concurrency', async () => {
    const id = randomUUID(), content = question('A newly drafted question', { familyKey: 'draft-family', learningObjective: 'Read the prompt', optionOrder: 'fixed' });
    await db.query('INSERT INTO admin_question_drafts(id,owner_id,content) VALUES($1,$2,$3)', [id,actor,content]);
    const draft = (await db.query('SELECT publish_question_draft($1,$2,1,$3::jsonb) d', [actor,id,content])).rows[0].d;
    const row = (await db.query('SELECT family_key,learning_objective,option_order FROM questions WHERE id=$1', [draft.question_id])).rows[0];
    assert.deepEqual(row, { family_key: 'draft-family', learning_objective: 'Read the prompt', option_order: 'fixed' });
    await reject('SELECT publish_question_draft($1,$2,99,$3::jsonb)', [actor,id,content], /Draft changed/);
  });
});
