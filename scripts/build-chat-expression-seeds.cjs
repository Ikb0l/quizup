const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { entries } = require('../client/src/lib/chat-emoji-data.json');
const { stickers } = require('./chat-sticker-sources.json');
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const sequences = new Set();
for (const entry of entries) for (const value of [entry[0], ...entry[5].map(skin => skin[0])]) {
  sequences.add(value); sequences.add(value.replaceAll('\ufe0f', ''));
}
const seed = 'INSERT INTO direct_chat_reaction_emoji(emoji) VALUES\n' + [...sequences].map(s => '(' + quote(s) + ')').join(',') + '\nON CONFLICT DO NOTHING;\n' +
  'INSERT INTO direct_chat_stickers(id,version,pack,asset_path,description_en,description_uz,keywords,width,height) VALUES\n' +
  stickers.map(s => '(' + [quote(s.id), s.version, quote(s.pack), quote(s.assetPath), quote(s.description.en), quote(s.description.uz), quote(s.keywords.join(' ')), s.width, s.height].join(',') + ')').join(',\n') + '\nON CONFLICT DO NOTHING;';
const target = path.join(root, 'server/migrations/059_direct_chat_expressions.sql');
fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replace(/(-- BEGIN GENERATED CATALOGUES[^\n]*\n)[\s\S]*?(-- END GENERATED CATALOGUES)/, '$1' + seed + '\n$2'));
console.log('Seeded ' + sequences.size + ' complete emoji sequences and ' + stickers.length + ' immutable sticker versions.');
