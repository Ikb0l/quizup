import { maxBackupBytes, readBackup } from './backupPackage';
import { getErrorMessage, OperatorFeedback } from '../../lib/errors';
import { unzipSync, strFromU8 } from 'fflate';
import { readSheet } from 'read-excel-file/web-worker';
import { parseCsv, rowsFromSheet, type RawRow } from './importParsing';

export interface ParsedImport {
  rows: RawRow[];
  assets: Record<string, Uint8Array>;
  hash: string;
  rowOffset: number;
  categories?: RawRow[];
  packageId?: string;
}
function boundedZip(bytes: Uint8Array, backup = false) {
  let size = 0,
    entries = 0;
  return unzipSync(bytes, {
    filter: (file) => {
      size += file.originalSize;
      entries++;
      if (entries > (backup ? 10000 : 1500)) throw new OperatorFeedback('Split the ZIP into archives with up to 1,500 entries each.');
      if (size > (backup ? maxBackupBytes + 4 * 1024 * 1024 : 50 * 1024 * 1024)) throw new OperatorFeedback('Split the ZIP so each archive expands to 50 MB or less.');
      if (file.originalSize > 20 * 1024 * 1024) throw new OperatorFeedback('Keep each file inside the ZIP at 20 MB or less.');
      if (
        file.name.split(/[\\/]/).includes('..') ||
        file.name.startsWith('/') ||
        file.name.includes('\0')
      )
        throw new OperatorFeedback('Use relative file paths inside the ZIP.');
      return !file.name.endsWith('/');
    },
  });
}
async function parse(
  bytes: Uint8Array,
  name: string
): Promise<{ rows: RawRow[]; rowOffset: number; categories?: RawRow[] }> {
  if (/\.xlsx$/i.test(name)) {
    boundedZip(bytes);
    const sheet = await readSheet(new Blob([bytes.slice().buffer]));
    return { rows: rowsFromSheet(sheet), rowOffset: 1 };
  }
  const text = strFromU8(bytes).replace(/^\uFEFF/, '');
  if (/\.csv$/i.test(name))
    return { rows: rowsFromSheet(parseCsv(text)), rowOffset: 1 };
  if (!/\.json$/i.test(name))
    throw new OperatorFeedback(
      'Choose JSON, CSV, XLSX, or a ZIP containing one of these files.'
    );
  const data = JSON.parse(text);
  const rows = Array.isArray(data) ? data : data?.questions;
  if (
    !Array.isArray(rows) ||
    rows.some((v) => !v || typeof v !== 'object' || Array.isArray(v))
  )
    throw new OperatorFeedback('Put the questions in a JSON array.');
  return {
    rows,
    rowOffset: 0,
    categories:
      !Array.isArray(data) && Array.isArray(data.categories)
        ? data.categories
        : undefined,
  };
}
self.onmessage = async (event: MessageEvent<{ file: File }>) => {
  try {
    const file = event.data.file;
    const isZip = /\.zip$/i.test(file.name);
    if (file.size > (isZip ? maxBackupBytes : 20 * 1024 * 1024))
      throw new OperatorFeedback(
        'Choose a file of 20 MB or less. Split larger collections into batches.'
      );
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const hash = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)),
      (n) => n.toString(16).padStart(2, '0')
    ).join('');
    let assets: Record<string, Uint8Array> = {},
      name = file.name;
    let data: Uint8Array = bytes;
    if (/\.zip$/i.test(name)) {
      // Inspect the central directory before allowing the larger backup envelope.
      const names = new Set<string>();
      unzipSync(bytes, { filter: entry => {
        if (names.has(entry.name)) throw new OperatorFeedback('The ZIP contains duplicate filenames.');
        names.add(entry.name);
        return false;
      } });
      const packageZip = names.has('manifest.json') && (names.has('topics.json') || names.has('questions-0.json'));
      assets = boundedZip(bytes, packageZip);
      if (packageZip) {
        const restored = await readBackup(assets);
        self.postMessage({ result: { ...restored, hash, assets: {} } satisfies ParsedImport });
        return;
      }
      const sources = Object.keys(assets).filter((n) =>
        /\.(json|csv|xlsx)$/i.test(n)
      );
      if (sources.length !== 1)
        throw new OperatorFeedback(
          'Include exactly one question data file in the ZIP. Images are optional.'
        );
      name = sources[0];
      data = assets[name];
      delete assets[name];
    }
    const result = await parse(data, name);
    if (!result.rows.length || result.rows.length > 5000)
      throw new OperatorFeedback('Import 1–5,000 questions at a time.');
    self.postMessage({
      result: { ...result, assets, hash } satisfies ParsedImport,
    });
  } catch (error) {
    self.postMessage({
      error: error instanceof SyntaxError ? 'Check the JSON syntax and select the file again.' : getErrorMessage(error, 'Couldn’t read the file. Check its format and try again.'),
    });
  }
};
