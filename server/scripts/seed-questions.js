#!/usr/bin/env node
// Kept only for callers of the old path. It must never mutate a database.
console.error('The legacy question seed has been retired. Run npm run seed to validate the IELTS pack, or npm run seed:apply to import it.');
process.exitCode = 1;
