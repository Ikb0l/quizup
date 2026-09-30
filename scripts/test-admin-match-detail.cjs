// Read-only check against the local app and an existing recorded match.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || '/tmp/ielts-playwright/node_modules/playwright/test.js');
const root = path.resolve(__dirname, '..');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env.wsl'), 'utf8').split(/\r?\n/)
  .filter(line => /^[A-Z][A-Z0-9_]*=/.test(line)).map(line => {
    const index = line.indexOf('=');
    return [line.slice(0, index), line.slice(index + 1).replace(/^['"]|['"]$/g, '')];
  }));
const matchId = process.argv[2] || execFileSync('docker', ['exec', 'beneficial-knowledge-wsl-postgres', 'psql',
  '-U', 'postgres', '-d', 'nakama', '-Atc',
  'SELECT match_id FROM match_history WHERE jsonb_array_length(questions_data)>0 ORDER BY completed_at DESC LIMIT 1'],
{ encoding: 'utf8' }).trim();

async function main() {
  assert.ok(matchId, 'An existing local match with questions is required');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/home/ikbol/.cache/ms-playwright/chromium-1223/chrome-linux64/chrome' });
  try {
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:3001');
    await page.evaluate(async ({ id, token }) => {
      const { useAdminAuthStore } = await import('/src/stores/authStore.ts');
      await useAdminAuthStore.getState().loginWithToken(Number(id), token);
    }, { id: env.ADMIN_TELEGRAM_IDS.split(',')[0], token: env.ADMIN_LOGIN_TOKEN });
    const match = await page.evaluate(async matchId => {
      const { default: nakama } = await import('/src/lib/nakama.ts');
      return (await nakama.rpc('admin_get_match', { matchId })).match;
    }, matchId);
    assert.ok(Array.isArray(match.questionsData) && match.questionsData.length > 0);
    assert.ok(match.questionsData.every(question => question && typeof question === 'object'),
      `Expected decoded question objects; first entry is ${typeof match.questionsData[0]}`);
    for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto('http://127.0.0.1:3001/matches/' + encodeURIComponent(matchId));
      await expect(page.getByRole('heading', { name: 'Match Details', exact: true })).toBeVisible();
      await expect(page.locator('tbody tr')).toHaveCount(match.questionsData.length);
      await expect(page.locator('tbody tr').first().locator('td').nth(1)).toHaveText(match.questionsData[0].questionText);
      const unanswered = match.questionsData.reduce((count, question) => count + Number(question.player1Answer == null) + Number(question.player2Answer == null), 0);
      await expect(page.getByText('No answer', { exact: true })).toHaveCount(unanswered);
      console.log(`PASS ${viewport.width}px: existing match opens with ${match.questionsData.length} question records and ${unanswered} unanswered entries`);
    }
    assert.deepEqual(errors, []);
    console.log('PASS real local RPC returns decoded objects; no browser errors; no data changed');
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
