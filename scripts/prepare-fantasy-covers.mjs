import { readFileSync, writeFileSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = resolve(root, 'client/artwork/fantasy-covers');
const sources = JSON.parse(readFileSync(resolve(sourceDir, 'generated-sources.json')));
const manifest = {};
for (const [id, source] of Object.entries(sources)) {
  const local = resolve(sourceDir, 'sources', id + '.png');
  mkdirSync(dirname(local), { recursive: true });
  if (!process.argv.includes('--local')) copyFileSync(source, local);
  const sizes = {};
  for (const width of [768, 1536, 2048]) {
    const name = id + '-' + (width === 2048 ? 'original' : width) + '.webp';
    const output = resolve(root, 'client/public/assets/worlds', name);
    mkdirSync(dirname(output), { recursive: true });
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', local, '-vf', `scale=${width}:-2:flags=lanczos`, '-c:v', 'libwebp', '-quality', width === 2048 ? '92' : '82', '-compression_level', '6', '-frames:v', '1', output]);
    const bytes = statSync(output).size;
    if (bytes > (width === 768 ? 110000 : width === 1536 ? 350000 : 700000)) throw new Error(`${id} ${width}px over budget: ${bytes}`);
    sizes[width] = bytes;
    const admin = resolve(root, 'admin/public/assets/worlds', name); mkdirSync(dirname(admin), { recursive: true }); copyFileSync(output, admin);
  }
  manifest[id] = { source: 'sources/' + id + '.png', sizes };
  console.log(id, sizes);
}
writeFileSync(resolve(sourceDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
