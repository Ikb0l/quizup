const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.join(__dirname, '../..');
const hash = createHash('sha256');
function add(relative) {
  const absolute = path.join(root, relative);
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) add(name);
    else if (entry.isFile() && !name.endsWith('schema-manifest.generated.ts')) {
      hash.update(name.replaceAll('\\', '/'));
      hash.update(fs.readFileSync(path.join(root, name)));
    }
  }
}
add('server/src');
add('server/migrations');
hash.update(fs.readFileSync(path.join(root, 'server/production.yml')));
hash.update(fs.readFileSync(path.join(root, 'server/scripts/bundle.js')));
hash.update(fs.readFileSync(path.join(root, 'package-lock.json')));
process.stdout.write(hash.digest('hex').slice(0, 16) + '\n');
