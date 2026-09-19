#!/usr/bin/env node
const { Client } = require('pg');
async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--apply')) throw new Error('Usage: prune-question-assets.cjs [--apply]');
  if (!process.env.DATABASE_URL && !process.env.DB_NAME) throw new Error('Set DATABASE_URL or DB_NAME explicitly');
  const db = new Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 5432),
    database: process.env.DB_NAME, user: process.env.DB_USER || process.env.POSTGRES_USER || 'postgres',
    password: process.env.DB_PASSWORD || process.env.PGPASSWORD,
  });
  await db.connect();
  try {
    const apply = args.includes('--apply');
    const result = await db.query('SELECT prune_unused_question_images($1) AS count', [apply]);
    console.log(JSON.stringify({ applied: apply, assets: result.rows[0].count, batchLimit: 100, gracePeriodDays: 7 }));
  } finally { await db.end(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
