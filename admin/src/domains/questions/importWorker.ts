import { unzipSync, strFromU8 } from 'fflate';
import { readSheet } from 'read-excel-file/web-worker';
import { parseCsv, rowsFromSheet, type RawRow } from './importParsing';

export interface ParsedImport {
  rows: RawRow[];
  assets: Record<string, Uint8Array>;
  hash: string;
  rowOffset: number;
  categories?: RawRow[];
}
function boundedZip(bytes: Uint8Array) {
  let size = 0,
    entries = 0;
  return unzipSync(bytes, {
    filter: (file) => {
      size += file.originalSize;
      entries++;
      if (
        size > 50 * 1024 * 1024 ||
        entries > 1500 ||
        file.originalSize > 20 * 1024 * 1024
      )
        throw Error('Archive exceeds the 50 MB expanded limit');
      if (
        file.name.split(/[\\/]/).includes('..') ||
        file.name.startsWith('/') ||
        file.name.includes('\0')
      )
        throw Error('Unsafe archive path');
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
    throw Error(
      'Choose JSON, CSV, XLSX, or a ZIP containing one of these files'
    );
  const data = JSON.parse(text);
  const rows = Array.isArray(data) ? data : data.questions;
  if (
    !Array.isArray(rows) ||
    rows.some((v) => !v || typeof v !== 'object' || Array.isArray(v))
  )
    throw Error('JSON must contain question objects in an array');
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
    if (file.size > 20 * 1024 * 1024)
      throw Error(
        'Use files under 20 MB; split larger collections into batches'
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
      assets = boundedZip(bytes);
      const sources = Object.keys(assets).filter((n) =>
        /\.(json|csv|xlsx)$/i.test(n)
      );
      if (sources.length !== 1)
        throw Error(
          'ZIP must contain exactly one question data file and optional images'
        );
      name = sources[0];
      data = assets[name];
      delete assets[name];
    }
    const result = await parse(data, name);
    if (!result.rows.length || result.rows.length > 5000)
      throw Error('Import 1–5,000 questions at a time');
    self.postMessage({
      result: { ...result, assets, hash } satisfies ParsedImport,
    });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
