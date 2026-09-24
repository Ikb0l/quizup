const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../..');
const target = path.join(root, 'admin/src/pages/__tournament_audit_repro.test.tsx');
// COPYFILE_EXCL prevents overwriting an existing file. Cleanup applies only to our own copy.
fs.copyFileSync(path.join(__dirname, 'admin-draft-repro.test.tsx'), target, fs.constants.COPYFILE_EXCL);
try {
  const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'src/pages/__tournament_audit_repro.test.tsx'],
    { cwd: path.join(root, 'admin'), stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} finally { fs.unlinkSync(target); }
