#!/usr/bin/env node
import { readFileSync } from 'node:fs';

const source = process.argv[2];
const required = Number(process.argv[3] || 300);
if (!source || !Number.isSafeInteger(required) || required < 1) {
  throw new Error('Usage: verify-runtime-config.mjs <path|-> [required-seconds]');
}

const content = readFileSync(source === '-' ? 0 : source, 'utf8');
let inMatch = false;
let configured = null;
for (const line of content.split(/\r?\n/)) {
  if (/^match:\s*$/.test(line)) {
    inMatch = true;
    continue;
  }
  if (inMatch && /^\S/.test(line)) break;
  if (!inMatch) continue;
  const match = line.match(/^\s+max_empty_sec:\s*(\d+)\s*(?:#.*)?$/);
  if (match) {
    configured = Number(match[1]);
    break;
  }
}

if (!Number.isSafeInteger(configured) || configured < required) {
  throw new Error(
    `Runtime config max_empty_sec must be at least ${required} seconds; received ${configured ?? 'missing'}`
  );
}

console.log(`Runtime config OK: max_empty_sec=${configured} (required ${required}).`);
