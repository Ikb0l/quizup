import { webcrypto } from 'node:crypto';
import { unzipSync, strToU8 } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { makeBackup, readBackup } from './backupPackage';

afterEach(() => vi.unstubAllGlobals());
it('validates all parts and topic settings before returning any rows', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const topics = [{ categoryKey: 'final', tournamentOnly: true, ratingPolicy: 'topic' }];
  const rows = [1,2,3].map(i => ({ id: 'fixture-'+i, category: 'final', selectionValid: true, publiclyExposed: i===2 }));
  const archive = await makeBackup('76df9a40-7ef8-49d0-897a-c318971b62e5', rows.length, async offset => ({
    rows: rows.slice(offset,offset+2), topics: offset===0 ? topics : undefined,
  }));
  const files = unzipSync(archive);
  expect(await readBackup(files)).toMatchObject({ rows, categories: topics });
  const missing = { ...files }; delete missing['questions-0.json'];
  await expect(readBackup(missing)).rejects.toThrow('incomplete');
  await expect(readBackup({ ...files, 'questions-1.json': files['questions-0.json'] })).rejects.toThrow('incomplete');
  await expect(readBackup({ ...files, 'topics.json': strToU8('[]') })).rejects.toThrow('incomplete');
  await expect(makeBackup('fixture', 4, async offset => ({rows: rows.slice(offset),topics}))).rejects.toThrow('incomplete');
});
