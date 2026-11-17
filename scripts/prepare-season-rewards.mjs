import { readFileSync, writeFileSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = resolve(root, 'client/artwork/season-rewards-v2');
const sources = JSON.parse(readFileSync(resolve(sourceDir, 'generated-sources.json')));
const { jobs } = JSON.parse(readFileSync(resolve(sourceDir, 'prompts.json')));
const manifest = {};
for (const job of jobs) {
  const {id,kind} = job, source = sources[id];
  if (!source) throw Error('Missing generated artwork: ' + id);
  const local = resolve(sourceDir, 'sources', id + '.png');
  mkdirSync(dirname(local), { recursive: true });
  if (!process.argv.includes('--local')) copyFileSync(source, local);
  const sizes = {};
  for (const width of [160, 640]) {
    // Leave a real transparent perimeter for feather tips, gems and focus treatments.
    const inside = Math.round(width * .94 / 2) * 2;
    const output = resolve(root, 'client/public/assets/season-rewards-v2', `${id}-${width}.webp`);
    mkdirSync(dirname(output), { recursive: true });
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', local, '-vf', `scale=${inside}:${inside}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${width}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`, '-c:v', 'libwebp', '-quality', '88', '-compression_level', '6', '-frames:v', '1', output]);
    const bytes = statSync(output).size;
    if (bytes > (width === 160 ? 30000 : 220000)) throw new Error(`${id} ${width}px over budget: ${bytes}`);
    sizes[width] = bytes;
    const admin = resolve(root, 'admin/public/assets/season-rewards-v2', `${id}-${width}.webp`); mkdirSync(dirname(admin), { recursive: true }); copyFileSync(output, admin);
  }
  manifest[id] = { kind, source: 'sources/' + id + '.png', sizes };
  console.log(id, sizes);
}
writeFileSync(resolve(sourceDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
