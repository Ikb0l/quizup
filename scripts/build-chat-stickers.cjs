// Reproduce the bundled, immutable sticker assets from their pinned upstream sources.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const manifest = require('./chat-sticker-sources.json');

async function main() {
  for (const source of manifest.sources) {
    const response = await fetch(source.url);
    if (!response.ok) throw new Error('Asset download failed: ' + response.status);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== source.sha256) throw new Error('Asset checksum mismatch: ' + source.path);
    for (const app of ['client', 'admin']) {
      const target = path.join(root, app, 'public', source.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, bytes);
    }
  }
  fs.writeFileSync(path.join(root, 'client/src/lib/chat-sticker-data.json'), JSON.stringify(manifest.stickers) + '\n');
  // Administrative evidence needs the same glyph coverage as the conversation.
  for (const font of require('./chat-emoji-font-sources.json').fonts) {
    const bytes = fs.readFileSync(path.join(root, 'client/public/fonts/chat-emoji-v40', font.file));
    if (createHash('sha256').update(bytes).digest('hex') !== font.sha256) throw new Error('Emoji font checksum mismatch: ' + font.file);
    const target = path.join(root, 'admin/public/fonts/chat-emoji-v40', font.file);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
  }
  fs.copyFileSync(path.join(root, 'client/public/licenses/chat/NOTO-EMOJI.txt'), path.join(root, 'admin/public/licenses/chat/NOTO-EMOJI.txt'));
  fs.mkdirSync(path.join(root, 'admin/src/styles'), { recursive: true });
  fs.copyFileSync(path.join(root, 'client/src/styles/chat-emoji-font.css'), path.join(root, 'admin/src/styles/chat-emoji-font.css'));
  console.log('Verified and bundled ' + manifest.stickers.length + ' static stickers for client and report evidence.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
