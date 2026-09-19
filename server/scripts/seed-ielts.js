#!/usr/bin/env node
// Validate the entire pack before opening a write transaction. Existing IDs and
// unrelated authored questions are preserved; removed seed records are deactivated.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { Client } = require('pg');
const SEEDS_DIR = path.join(__dirname, '..', 'seeds');

function categoryForQuestion(q) {
  if (q.question_type === 'true_false_not_given') {
    return q.metadata?.variant === 'yes_no_not_given' ? 'ielts_ynng' : 'ielts_tfng';
  }
  if (q.question_type === 'mcq') return 'ielts_mcq';
  if (q.question_type === 'heading_match') return 'ielts_headings';
  throw new Error('Unknown IELTS question type: ' + q.question_type);
}

function loadSeedQuestions(directory = SEEDS_DIR) {
  const files = fs.readdirSync(directory).filter(f => /^ielts-.*\.json$/.test(f)).sort();
  const records = [], keys = new Set();
  for (const file of files) {
    const questions = JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8'));
    if (!Array.isArray(questions)) throw new Error(file + ': expected questions array');
    for (const [index, q] of questions.entries()) {
      if (!q || typeof q.question_text !== 'string' || !q.question_text.trim() ||
          !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6 ||
          q.options.some(option => typeof option !== 'string' || !option.trim()) ||
          new Set(q.options.map(option => option.trim().replace(/\s+/g, ' '))).size !== q.options.length ||
          !Number.isInteger(q.correct_index) || q.correct_index < 0 || q.correct_index >= q.options.length ||
          !['easy', 'medium', 'hard'].includes(q.difficulty || 'medium') ||
          (q.passage_text != null && typeof q.passage_text !== 'string')) {
        throw new Error(`${file}: invalid question ${index + 1}`);
      }
      const category = categoryForQuestion(q);
      // Metadata identifies the source item independently of mutable answer text.
      const identity = [q.source_reference || file, q.question_type, q.metadata?.passage_num,
        q.metadata?.item_text || q.question_text];
      const sourceKey = 'ielts:' + createHash('sha256').update(JSON.stringify(identity)).digest('hex');
      if (keys.has(sourceKey)) throw new Error(`${file}: duplicate source item ${index + 1}`);
      keys.add(sourceKey);
      records.push({ ...q, category, sourceKey });
    }
  }
  if (!records.length) throw new Error('No IELTS seed questions found; database left unchanged');
  return records;
}

async function importIeltsQuestions(client, records) {
  if (!records.length) throw new Error('Empty seed pack');
  await client.query('BEGIN');
  try {
    // Serialize this importer and ordinary question writes while adopting legacy IDs.
    await client.query('LOCK TABLE questions IN SHARE ROW EXCLUSIVE MODE');
    const categories = [...new Set(records.map(q => q.category))];
    const available = await client.query('SELECT category_key FROM categories WHERE category_key = ANY($1::text[])', [categories]);
    if (categories.some(category => !available.rows.some(row => row.category_key === category))) {
      throw new Error('Create all IELTS categories before importing the pack');
    }
    for (const q of records) {
      // Adopt one matching legacy row if this source has not yet been indexed.
      // This also repairs first-row category misclassification without changing ID.
      await client.query(`UPDATE questions SET seed_source_key=$1
        WHERE id=(SELECT id FROM questions WHERE seed_source_key IS NULL
          AND category IN ('ielts_tfng','ielts_ynng','ielts_mcq','ielts_headings')
          AND source_reference=$2 AND question_type=$3 AND question_text=$4 AND COALESCE(passage_text,'')=$5
          ORDER BY id LIMIT 1)
        AND NOT EXISTS(SELECT 1 FROM questions WHERE seed_source_key=$1)`,
      [q.sourceKey,q.source_reference || '',q.question_type,q.question_text,q.passage_text || '']);
      await client.query(`INSERT INTO questions
        (category,difficulty,question_text,options,correct_index,explanation,source_reference,question_type,passage_text,is_active,seed_source_key)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,true,$10)
        ON CONFLICT(seed_source_key) DO UPDATE SET category=EXCLUDED.category,difficulty=EXCLUDED.difficulty,
          question_text=EXCLUDED.question_text,options=EXCLUDED.options,correct_index=EXCLUDED.correct_index,
          explanation=EXCLUDED.explanation,source_reference=EXCLUDED.source_reference,question_type=EXCLUDED.question_type,
          passage_text=EXCLUDED.passage_text,is_active=true,updated_at=now()`,
      [q.category,q.difficulty || 'medium',q.question_text,JSON.stringify(q.options),q.correct_index,
        q.explanation || '',q.source_reference || '',q.question_type,q.passage_text || '',q.sourceKey]);
    }
    await client.query("UPDATE questions SET is_active=false,updated_at=now() WHERE seed_source_key LIKE 'ielts:%' AND NOT(seed_source_key=ANY($1::text[]))", [records.map(q => q.sourceKey)]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const records = loadSeedQuestions();
  const client = new Client({
    host: process.env.POSTGRES_HOST || 'localhost', port: Number(process.env.POSTGRES_PORT || 5432),
    database: process.env.POSTGRES_DB || 'nakama', user: process.env.POSTGRES_USER || 'postgres',
    password: process.env.POSTGRES_PASSWORD || 'localdb',
  });
  try {
    await client.connect();
    await importIeltsQuestions(client, records);
    console.log(`Imported ${records.length} IELTS source items atomically`);
  } finally { await client.end(); }
}

module.exports = { categoryForQuestion, loadSeedQuestions, importIeltsQuestions };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
