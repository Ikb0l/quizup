const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../../..');

function locationBlocks(config) {
  const lines = config.split(/\r?\n/);
  const blocks = [];
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(/^\s*(location\s+[^{]+)\{\s*$/);
    if (!match) continue;
    let depth = 1;
    const body = [];
    for (let cursor = index + 1; cursor < lines.length && depth > 0; cursor++) {
      depth += (lines[cursor].match(/\{/g) || []).length;
      depth -= (lines[cursor].match(/\}/g) || []).length;
      if (depth > 0) body.push(lines[cursor]);
    }
    blocks.push({ location: match[1].trim(), body: body.join('\n') });
  }
  return blocks;
}

function assertSecurityHeaders(config, label) {
  const blocks = locationBlocks(config).filter(block => /\badd_header\b/.test(block.body));
  assert.ok(blocks.length > 0, `${label} must define cache or content headers`);
  for (const block of blocks) {
    for (const header of [
      'X-Content-Type-Options',
      'X-XSS-Protection',
      'Referrer-Policy',
      'Strict-Transport-Security',
      'Content-Security-Policy',
    ]) {
      assert.match(block.body, new RegExp(`add_header ${header}\\b`),
        `${label} ${block.location} must preserve ${header}`);
    }
  }
}

test('fingerprinted assets are immutable while entry documents and media revalidate', () => {
  for (const configPath of ['client/nginx.conf', 'admin/nginx.conf']) {
    const config = fs.readFileSync(path.join(root, configPath), 'utf8');
    assert.match(config, /location \^~ \/assets\/ \{[\s\S]*?Cache-Control "public, max-age=31536000, immutable" always;/);
    assert.match(config, /location \/ \{[\s\S]*?Cache-Control "no-cache, no-store, must-revalidate" always;/);
  }

  const client = fs.readFileSync(path.join(root, 'client/nginx.conf'), 'utf8');
  assert.match(client, /location ~\* \\\.\(webp\|avif\|mp3\|ogg\|wav\|m4a\|mp4\|webm\)\$\s*\{[\s\S]*?Cache-Control "public, no-cache";/);
  assert.match(
    client,
    /location = \/admin-preview \{[\s\S]*?connect-src 'self';[\s\S]*?\}/,
    'The embedded player preview must load its same-origin locale assets',
  );
  const admin = fs.readFileSync(path.join(root, 'admin/nginx.conf'), 'utf8');
  assert.match(admin, /location ~\* \\\.\(png\|jpg\|jpeg\|gif\|ico\|svg\|woff\|woff2\|ttf\|eot\)\$\s*\{[\s\S]*?Cache-Control "public, no-cache" always;/);
  assertSecurityHeaders(client, 'client nginx');
  assertSecurityHeaders(admin, 'admin nginx');
  assert.match(admin, /add_header X-Frame-Options "DENY" always;/);
  assert.match(admin, /frame-ancestors 'none'/);
  assert.match(admin, /frame-src 'self' https:\/\/app\.quizupuz\.chat;/,
    'Admin must allow only its player preview origin while remaining unembeddable');
  assert.doesNotMatch(admin, /frame-src 'none'/);
});

test('Caddy setup uses mutually exclusive asset policies and validates before replacing live config', () => {
  const script = fs.readFileSync(path.join(root, 'scripts/setup-caddy-reverse-proxy.sh'), 'utf8');
  assert.match(script, /@immutableAssets path \/assets\/\*/);
  assert.match(script, /header @immutableAssets Cache-Control "public, max-age=31536000, immutable"/);
  assert.match(script, /@revalidatedAssets not path \/assets\/\*/);
  assert.match(script, /header @revalidatedAssets Cache-Control "no-cache"/);
  assert.doesNotMatch(script, /^\s*header\s+Cache-Control\b/m, 'an unscoped Caddy header can duplicate or override asset policy');
  assert.match(script, /caddy validate --config "\$TEMP_CADDYFILE"/);
  assert.match(script, /cp -a "\$CADDYFILE" "\$BACKUP_CADDYFILE"/);
  assert.match(script, /install -m 0644 "\$TEMP_CADDYFILE" "\$CADDYFILE"/);
  assert.match(script, /restore_previous_config/);
});
