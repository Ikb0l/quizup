import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// Native-resolution, lossless delivery for large versus panels. No upscaling.
// Usage: node scripts/export-original-covers.mjs <original-PNG-root>
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!process.argv[2]) throw new Error('Pass the directory containing the original cover PNGs.');
const sources = {
  ...JSON.parse(readFileSync(resolve(root, 'client/artwork/progression-cover-sources.json'))),
  constellation: 'exec-1de36e31-3fd4-4b45-8d71-2c0075cb8ab8.png',
  open_library: 'exec-240ada09-75af-41ef-91c3-d9a18b91f681.png',
  night_library: 'exec-63430568-5c13-4be1-8002-1972be24970e.png',
};
const files = new Map();
function scan(dir) { for (const file of readdirSync(dir, { withFileTypes: true })) {
  const path = resolve(dir, file.name);
  if (file.isDirectory()) scan(path); else files.set(file.name, path);
} }
scan(resolve(process.argv[2]));
const manifest = {}, widths = {};
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
for (const [id, filename] of Object.entries(sources)) {
  const source = files.get(filename);
  if (!source) throw new Error('Missing original: ' + filename);
  const { streams: [{ width, height }] } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', source]));
  const output = resolve(root, `client/public/assets/progression/cover-${id}-original.webp`);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', source, '-pix_fmt', 'bgra', '-c:v', 'libwebp', '-lossless', '1', '-quality', '100', '-compression_level', '6', '-frames:v', '1', output]);
  const bytes = statSync(output).size;
  if (bytes > 3_000_000) throw new Error(`${id} exceeds the full-detail budget: ${bytes}`);
  widths[id] = width;
  manifest[id] = { source: filename, sourceSha256: hash(source), width, height, bytes, sha256: hash(output), lossless: true };
  console.log(`${id}: ${width}x${height}, ${Math.round(bytes / 1024)} KiB`);
}
writeFileSync(resolve(root, 'client/artwork/original-cover-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
writeFileSync(resolve(root, 'client/src/components/progression/originalCoverWidths.json'), JSON.stringify(widths, null, 2) + '\n');
