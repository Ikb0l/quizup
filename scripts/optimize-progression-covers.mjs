import { readFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// Run with the image_gen output directory. Original PNGs remain untouched.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!process.argv[2]) throw new Error('Pass the directory containing the generated cover PNGs.');
const sources = JSON.parse(readFileSync(resolve(root, 'client/artwork/progression-cover-sources.json')));
for (const [id, filename] of Object.entries(sources)) {
  for (const width of [768, 1536]) {
    const output = resolve(root, `client/public/assets/progression/cover-${id}-${width}.webp`);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', resolve(process.argv[2], filename), '-vf', `scale=${width}:-2:flags=lanczos`, '-c:v', 'libwebp', '-quality', '82', '-compression_level', '6', '-frames:v', '1', output]);
    const bytes = statSync(output).size;
    if (bytes > (width === 768 ? 100_000 : 300_000)) throw new Error(`${id} exceeds the ${width}px asset budget: ${bytes} bytes`);
    console.log(`${id} ${width}px: ${(bytes / 1024).toFixed(1)} KiB`);
  }
}
