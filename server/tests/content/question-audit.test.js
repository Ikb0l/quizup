const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const script = path.resolve(__dirname, '../../../scripts/audit-questions.mjs');
const modulePromise = import(pathToFileURL(script).href);
const question = (overrides = {}) => ({ id: 'a', category: 'science', difficulty: 'easy', question_text: 'Which gas?', options: ['Oxygen', 'Helium'], correct_index: 0, question_type: 'mcq', explanation: 'Explanation with supporting reasoning.', source_reference: 'Editorial source', is_active: true, ...overrides });
const codes = report => report.issues.map(issue => issue.code);

test('rejects malformed answer indices and structures without coercing them', async () => {
  const { auditQuestions } = await modulePromise;
  for (const correct_index of [-1, 2, 0.1, '0', null]) {
    assert.ok(codes(auditQuestions([question({ correct_index })])).includes('invalid_correct_index'));
  }
  const report = auditQuestions([null, question({ id: 'bad', options: [' ', 2], question_text: ' ', difficulty: 'unknown', question_type: 'essay' })]);
  for (const code of ['invalid_row', 'invalid_options', 'missing_prompt', 'invalid_difficulty', 'invalid_question_type']) assert.ok(codes(report).includes(code), code);
  assert.ok(codes(auditQuestions([question({ options: ['Oxygen', ' Oxygen '] })])).includes('duplicate_options'));
});

test('supports exported camelCase and JSON options; does not mutate input', async () => {
  const { auditQuestions } = await modulePromise;
  const input = [{ id: 'a', category: 'science', difficulty: 'medium', questionText: 'Which gas?', options: '["Oxygen","Helium"]', correctIndex: 1, questionType: 'mcq', explanation: 'Reasoning.', sourceReference: 'Source', isActive: true }];
  const before = JSON.stringify(input);
  assert.equal(auditQuestions(input).totals.errors, 0);
  assert.equal(JSON.stringify(input), before);
});

test('duplicates compare answer text after option reordering and include passage context', async () => {
  const { auditQuestions } = await modulePromise;
  const report = auditQuestions([
    question(), question({ id: 'b', question_text: ' Which   gas? ', options: ['Helium', 'Oxygen'], correct_index: 1 }),
    question({ id: 'c', passage_text: 'A different passage.' }),
    question({ id: 'd', question_text: 'Which gas!' }),
  ]);
  assert.equal(report.duplicateGroups.length, 1);
  assert.equal(report.duplicateGroups[0].kind, 'duplicate_question');
  assert.deepEqual(report.duplicateGroups[0].ids, ['a', 'b']);
  assert.equal(report.totals.errors, 0);
});

test('flags conflicting answers only when prompt, context, and option set match', async () => {
  const { auditQuestions } = await modulePromise;
  const report = auditQuestions([question(), question({ id: 'b', correct_index: 1 }), question({ id: 'c', options: ['Nitrogen', 'Hydrogen'] })]);
  assert.equal(report.duplicateGroups[0].kind, 'conflicting_answers');
  assert.deepEqual(report.duplicateGroups[0].answers, ['Helium', 'Oxygen']);
  assert.equal(report.totals.questionsWithErrors, 2);
});

test('keeps different image subjects distinct but catches conflicts for the same image', async () => {
  const { auditQuestions } = await modulePromise;
  const rows = [
    question({ image: { id: 'flag-a' } }),
    question({ id: 'b', image_id: 'flag-b', correct_index: 1 }),
    question({ id: 'c', imageId: 'flag-a', correct_index: 1 }),
    question({ id: 'd', image: { dataUrl: 'data:image/jpeg;base64,other' }, correct_index: 1 }),
    question({ id: 'e' }),
  ];
  const report = auditQuestions(rows);
  assert.equal(report.duplicateGroups.length, 1);
  assert.deepEqual(report.duplicateGroups[0].ids, ['a', 'c']);
  assert.equal(report.duplicateGroups[0].kind, 'conflicting_answers');
  assert.equal(report.totals.questionsWithErrors, 2);
});

test('tracks inventory gaps and explanations; excludes inactive records by default', async () => {
  const { auditQuestions } = await modulePromise;
  const rows = [question({ explanation: '', source_reference: null }), question({ id: 'inactive', is_active: false, difficulty: 'hard' })];
  const report = auditQuestions(rows, { categories: [{ id: 'science', is_active: true }, { id: 'history', is_active: true }] });
  assert.equal(report.totals.audited, 1);
  assert.equal(report.totals.inactiveExcluded, 1);
  assert.equal(report.distribution.find(s => s.category === 'science').explanations, 0);
  assert.ok(report.coverageGaps.some(s => s.category === 'history' && s.difficulty === 'easy'));
  assert.ok(codes(report).includes('missing_explanation'));
  assert.ok(codes(report).includes('missing_source_reference'));
  assert.equal(auditQuestions(rows, { includeInactive: true }).totals.audited, 2);
  assert.ok(codes(auditQuestions([question()], { categories: [] })).includes('unknown_category'));
});

test('boolean validation accepts Yes/No variant and detects source mapping conflicts', async () => {
  const { auditQuestions } = await modulePromise;
  const tfng = question({ category: 'ielts_ynng', question_type: 'true_false_not_given', options: ['Yes', 'No', 'Not Given'], passage_text: 'Sufficient text for a synthetic unit fixture.', metadata: { correct_answers: ['YES'] } });
  assert.equal(auditQuestions([tfng]).totals.errors, 0);
  assert.ok(codes(auditQuestions([{ ...tfng, correct_index: 1 }])).includes('source_answer_mismatch'));
  assert.ok(codes(auditQuestions([{ ...tfng, options: ['No', 'Yes', 'Not Given'] }])).includes('invalid_boolean_options'));
  assert.ok(codes(auditQuestions([{ ...tfng, passage_text: '' }])).includes('missing_passage'));
});

test('flags shared short heading excerpts as review candidates, not proven invalidity', async () => {
  const { auditQuestions } = await modulePromise;
  const first = question({ question_type: 'heading_match', question_text: 'Choose the correct heading for: Paragraph A', passage_text: 'A short opening excerpt.', explanation: 'Choose the correct heading from the list below.' });
  const report = auditQuestions([first, { ...first, id: 'b', question_text: 'Choose the correct heading for: Paragraph B' }]);
  assert.equal(report.issueCounts.shared_short_heading_excerpt, 2);
  assert.equal(report.issueCounts.instruction_only_explanation, 2);
  assert.equal(report.totals.errors, 0);
  assert.equal(report.duplicateGroups.length, 0);
});

test('loads mixed seed categories per row exactly as the importer does', async t => {
  const { loadQuestions, auditQuestions } = await modulePromise;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'question-audit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rows = [
    { ...question(), category: undefined, question_type: 'true_false_not_given', options: ['True', 'False', 'Not Given'], passage_text: 'Context' },
    { ...question({ id: 'b' }), category: undefined, question_type: 'true_false_not_given', options: ['Yes', 'No', 'Not Given'], passage_text: 'Context', metadata: { variant: 'yes_no_not_given' } },
  ];
  fs.writeFileSync(path.join(dir, 'ielts-fixture.json'), JSON.stringify(rows));
  const input = loadQuestions([dir]);
  assert.equal(input.questions[0].category, 'ielts_tfng');
  assert.equal(input.questions[1].category, 'ielts_ynng');
  assert.equal(auditQuestions(input.questions).issueCounts.mixed_seed_category, undefined);
  assert.equal(input.questions[0]._audit.categoryInferred, true);
  assert.match(input.sources[0].sha256, /^[0-9a-f]{64}$/);
});

test('CLI is deterministic, preserves files, and uses exit codes for errors', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'question-audit-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'fixture.json');
  const input = JSON.stringify({ questions: [question({ correct_index: 99 })] });
  fs.writeFileSync(file, input);
  const args = [script, file, '--format', 'json'];
  const first = execFileSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(execFileSync(process.execPath, args, { encoding: 'utf8' }), first);
  assert.equal(JSON.parse(first).totals.questionsWithErrors, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), input);
  assert.equal(spawnSync(process.execPath, [...args, '--strict']).status, 1);
  assert.equal(spawnSync(process.execPath, [script, '--format', 'csv']).status, 2);
  fs.writeFileSync(file, '{');
  assert.equal(spawnSync(process.execPath, [script, file]).status, 2);
});


test('preserves meaningful case and punctuation differences in options and conflicts', async () => {
  const { auditQuestions } = await modulePromise;
  const rows = [question({ question_text: 'Which spelling?', options: ['Polish', 'polish'] }), question({ id: 'b', question_text: 'Which spelling?', options: ['POLISH', 'polish'], correct_index: 1 })];
  const report = auditQuestions(rows);
  assert.equal(report.totals.errors, 0);
  assert.equal(report.duplicateGroups.length, 0);
  assert.equal(report.issueCounts.similar_option_text, 2);
  assert.equal(auditQuestions([question({ options: ['C++', 'C'] })]).totals.errors, 0);
});

test('distinguishes explanation presence from placeholders and unresolved drafting notes', async () => {
  const { auditQuestions } = await modulePromise;
  const report = auditQuestions([question({ explanation: ' no explanation ' }), question({ id: 'b', explanation: "Wait, let's provide a better modal option." })]);
  assert.equal(report.distribution[0].explanations, 2);
  assert.equal(report.issueCounts.placeholder_explanation, 1);
  assert.equal(report.issueCounts.drafting_notes_in_explanation, 1);
});


test('remediation proposes within-category duplicates only and retains the best explanation', async () => {
  const { buildRemediationPlan, questionFingerprint } = await modulePromise;
  const rows = [question({ id: 'a', explanation: 'no explanation', times_shown: 100 }), question({ id: 'b', times_shown: 1 }), question({ id: 'c', category: 'another_topic' })];
  const before = JSON.stringify(rows);
  const plan = buildRemediationPlan(rows);
  assert.equal(plan.totals.plannedDeactivations, 1);
  assert.equal(plan.actions[0].id, 'a');
  assert.equal(plan.actions[0].retainedId, 'b');
  assert.equal(plan.actions[0].expectedRetainedFingerprint, questionFingerprint(rows[1]));
  assert.equal(plan.applied, false);
  assert.equal(JSON.stringify(rows), before);
  assert.notEqual(questionFingerprint({ ...rows[0], options: ['Changed', 'Helium'] }), plan.actions[0].expectedFingerprint);
  assert.equal(questionFingerprint({ ...rows[0], _audit: { source: 'loader' } }), plan.actions[0].expectedFingerprint);
  assert.notEqual(questionFingerprint({ ...rows[0], metadata: { _audit: 'stored content' } }), questionFingerprint({ ...rows[0], metadata: {} }));
});

test('remediation quarantines conflicting answers and never retains an invalid-options duplicate', async () => {
  const { buildRemediationPlan } = await modulePromise;
  const rows = [question(), question({ id: 'b', correct_index: 1 }), question({ id: 'c', options: ['Same', 'Same'] }), question({ id: 'd', options: ['Same', 'Same'] })];
  const plan = buildRemediationPlan(rows);
  assert.equal(plan.totals.quarantine, 4);
  assert.equal(plan.totals.duplicateDeactivations, 0);
  assert.equal(plan.totals.remainingActive, 0);
  assert.ok(plan.actions.every(a => a.reason === 'editorial_quarantine'));
});

test('remediation breaks keeper ties by use count then ID and rejects ambiguous row identities', async () => {
  const { buildRemediationPlan } = await modulePromise;
  const rows = [question({ id: 'a', times_shown: 1 }), question({ id: 'z', times_shown: 10 }), question({ id: 'b', times_shown: 10 })];
  const plan = buildRemediationPlan(rows);
  assert.ok(plan.actions.every(a => a.retainedId === 'b'));
  assert.deepEqual(buildRemediationPlan([...rows].reverse()).actions, plan.actions);
  assert.throws(() => buildRemediationPlan([question(), question()]), /unique id/);
  assert.throws(() => buildRemediationPlan([question({ id: undefined })]), /unique id/);
});
