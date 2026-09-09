// Regenerate the bundled catalogue from pinned, hash-verified upstream data.
const fs = require('node:fs/promises'), path = require('node:path'), { createHash } = require('node:crypto');
const sources = require('./chat-emoji-sources.json');
const root = path.resolve(__dirname, '..'), cache = path.join(root, 'logs/chat-emoji-sources');
(async () => {
  await fs.mkdir(cache, { recursive: true });
  const files = {};
  for (const source of sources) {
    let data;
    try { data = await fs.readFile(path.join(cache, source.file)); }
    catch {
      const response = await fetch(source.url, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(source.file + ': HTTP ' + response.status);
      data = Buffer.from(await response.arrayBuffer());
    }
    if (createHash('sha256').update(data).digest('hex') !== source.sha256) throw new Error('Source hash changed: ' + source.file);
    await fs.writeFile(path.join(cache, source.file), data); files[source.file] = data.toString('utf8');
  }
  const emoji = JSON.parse(files['emojibase-en.json']);
  const annotations = { ...JSON.parse(files['cldr-uz.json']).annotations.annotations,
    ...JSON.parse(files['cldr-derived-uz.json']).annotationsDerived.annotations };
  const normalized = Object.fromEntries(Object.entries(annotations).map(([key, value]) => [key.replaceAll('\ufe0f', ''), value]));
  let missing = 0;
  const variant = e => {
    const uz = annotations[e.emoji] || normalized[e.emoji.replaceAll('\ufe0f', '')];
    if (!uz?.tts?.[0]) missing++;
    return { unicode: e.emoji, en: e.label, uz: uz?.tts?.[0] || e.label,
      ...(e.tone != null ? { tone: e.tone } : {}), ...(uz?.default ? { aliases: uz.default } : {}) };
  };
  const entries = emoji.filter(e => e.group != null && e.group !== 2).sort((a, b) => a.order - b.order).map(e => ({ ...variant(e),
    group: e.group, aliases: [...new Set([...(e.tags || []), ...(variant(e).aliases || [])])],
    ...(e.skins?.length ? { skins: e.skins.map(skin => { const { aliases, ...localized } = variant(skin); return localized; }) } : {}) }));
  const target = path.join(root, 'client/src/lib/chat-emoji-data.json');
  await fs.writeFile(target, JSON.stringify({ version: 'emoji17-cldr48.2-v1', entries: entries.map(e => [e.unicode, e.en, e.uz, e.group, e.aliases.filter(alias => alias !== e.en && alias !== e.uz), (e.skins || []).map(s => [s.unicode, s.en, s.uz, s.tone])]) }) + '\n');
  const licenses = path.join(root, 'client/public/licenses/chat'); await fs.mkdir(licenses, { recursive: true });
  await fs.writeFile(path.join(licenses, 'EMOJIBASE.txt'), files['EMOJIBASE-LICENSE']);
  await fs.writeFile(path.join(licenses, 'UNICODE.txt'), files['UNICODE-LICENSE']);
  console.log(JSON.stringify({ baseEmoji: entries.length, variants: entries.reduce((n, e) => n + 1 + (e.skins?.length || 0), 0), missingUzLabels: missing,
    bytes: (await fs.stat(target)).size }));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
