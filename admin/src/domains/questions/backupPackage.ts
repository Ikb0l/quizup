import { strFromU8, strToU8, zipSync } from 'fflate';
import { OperatorFeedback } from '../../lib/errors';
import type { RawRow } from './importParsing';

const maxRows = 250000;
export const maxBackupBytes = 384 * 1024 * 1024;
type Part = { name: string; rows: number; sha256: string };
type Manifest = { version: 3; packageId: string; count: number; topicsHash: string; parts: Part[] };
export type BackupPage = { rows: RawRow[]; topics?: RawRow[] };

async function digest(bytes: Uint8Array) {
  const value = await crypto.subtle.digest('SHA-256', bytes.slice().buffer);
  return Array.from(new Uint8Array(value), n => n.toString(16).padStart(2, '0')).join('');
}

export async function makeBackup(packageId: string, count: number, read: (offset: number) => Promise<BackupPage>) {
  if (!Number.isInteger(count) || count < 1 || count > maxRows) throw new OperatorFeedback('Choose a library containing 1–250,000 questions.');
  const files: Record<string, Uint8Array> = {};
  const manifest: Manifest = { version: 3, packageId, count, topicsHash: '', parts: [] };
  let size = 0;
  for (let offset = 0; offset < count;) {
    const page = await read(offset);
    if (!page.rows.length || offset + page.rows.length > count) throw new OperatorFeedback('Backup incomplete. Start the export again.');
    if (offset === 0) {
      if (page.topics && page.topics.length > 500) throw new OperatorFeedback('A backup package supports up to 500 topic definitions.');
      if (!page.topics?.length) throw new OperatorFeedback('The export is missing its topic settings.');
      files['topics.json'] = strToU8(JSON.stringify(page.topics));
      if (files['topics.json'].length > 20 * 1024 * 1024) throw new OperatorFeedback('Topic settings and artwork exceed the 20 MB limit for one backup part.');
      manifest.topicsHash = await digest(files['topics.json']);
      size = files['topics.json'].length;
    }
    const name = 'questions-' + manifest.parts.length + '.json';
    const bytes = strToU8(JSON.stringify(page.rows));
    size += bytes.length;
    if (size > maxBackupBytes) throw new OperatorFeedback('This library exceeds the 384 MB backup limit.');
    files[name] = bytes;
    manifest.parts.push({ name, rows: page.rows.length, sha256: await digest(bytes) });
    offset += page.rows.length;
  }
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(files, { level: 1 });
}

export async function readBackup(files: Record<string, Uint8Array>) {
  const fail = () => new OperatorFeedback('The backup is incomplete or has changed. Select the original ZIP file.');
  const m: Manifest = JSON.parse(strFromU8(files['manifest.json']));
  if (m.version !== 3 || !/^[\da-f-]{36}$/i.test(m.packageId) || !Number.isInteger(m.count) || m.count < 1 || m.count > maxRows ||
      !Array.isArray(m.parts) || !files['topics.json'] || Object.keys(files).length !== m.parts.length + 2 ||
      await digest(files['topics.json']) !== m.topicsHash) throw fail();
  const categories: RawRow[] = JSON.parse(strFromU8(files['topics.json']));
  if (!Array.isArray(categories) || !categories.length || categories.some(t => !t || typeof t.tournamentOnly !== 'boolean' || !['learning','inherit','topic','global'].includes(String(t.ratingPolicy)))) throw fail();
  const rows: RawRow[] = [];
  for (const [index, part] of m.parts.entries()) {
    const bytes = files[part.name];
    if (part.name !== 'questions-' + index + '.json' || !bytes || await digest(bytes) !== part.sha256) throw fail();
    const items: RawRow[] = JSON.parse(strFromU8(bytes));
    if (!Array.isArray(items) || items.length !== part.rows || !items.length || rows.length + items.length > m.count) throw fail();
    for (const item of items) {
      if (!item || typeof item.id !== 'string' || typeof item.publiclyExposed !== 'boolean' || typeof item.selectionValid !== 'boolean') throw fail();
      rows.push(item);
    }
  }
  if (rows.length !== m.count) throw fail();
  return { rows, categories, packageId: m.packageId, rowOffset: 0 };
}
