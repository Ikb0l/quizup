'use strict';

const { Client } = require('pg');

const connectionString = 'postgresql://postgres:loadtest-local@127.0.0.1:55439/nakama';
const stackId = 'beneficial-knowledge-capacity-2026-09-23';

async function main() {
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
    options: '-c default_transaction_read_only=on',
  });
  await client.connect();
  try {
    const result = await client.query(
      'SELECT current_database() AS database_name, stack_id FROM local_capacity_guard WHERE stack_id = $1',
      [stackId],
    );
    if (result.rowCount !== 1 || result.rows[0].database_name !== 'nakama') {
      throw new Error('Isolated capacity database marker is missing or unexpected');
    }
    process.stdout.write('Isolated capacity database marker verified on 127.0.0.1:55439/nakama.\n');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  process.stderr.write(`Native capacity preflight failed: ${error.message}\n`);
  process.exitCode = 1;
});
