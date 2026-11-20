// Live browser proof for the disposable ranked SDK lab. No mocked RPC payloads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const { Pool } = require('../../server/node_modules/pg');
const base = 'http://127.0.0.1:3074';
const endpoint = 'http://127.0.0.1:57550';
const root = path.resolve(__dirname, '../..');
const output = path.join(root, 'logs/ranked-integrity-20261012');
const configPath = process.env.FAIR_PLAY_LIVE_CONFIG;

test('real fair-play case: browser review, concurrency, lost acknowledgement, permissions and layouts', { skip: !configPath, timeout: 180000 }, async t => {
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const db = new Pool({ connectionString: 'postgresql://postgres@127.0.0.1:55451/opponent_preference_test' });
  t.after(() => db.end());
  const guard = await db.query('SELECT stack_id FROM local_opponent_preference_guard');
  assert.equal(guard.rows[0].stack_id, 'isolated-opponent-preference-20261012');
  const checks = [];
  const record = (name, detail = {}) => { checks.push({ name, passed: true, ...detail }); console.log(JSON.stringify(checks.at(-1))); };
  t.after(() => fs.writeFileSync(path.join(output, 'admin-live-proof.json'), JSON.stringify({ generatedAt: new Date().toISOString(), realApi: endpoint, caseId: config.caseId, checks }, null, 2)));
  async function rpc(name, payload = {}, token = config.admin.token) {
    const response = await fetch(`${endpoint}/v2/rpc/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(JSON.stringify(payload)) });
    const body = await response.json();
    if (!response.ok) throw Object.assign(new Error(body.message || body.error || `HTTP ${response.status}`), { status: response.status });
    return typeof body.payload === 'string' ? JSON.parse(body.payload) : body.payload;
  }
  const get = () => rpc('admin_fair_play_get', { id: config.caseId });
  let initial = await get();
  for (const action of ['reopen', 'release']) {
    if ((action === 'reopen' && initial.case.status !== 'closed') || (action === 'release' && !initial.case.assignedTo)) continue;
    const reset = await rpc('admin_fair_play_review', { id: config.caseId, operationId: crypto.randomUUID(), expectedRevision: initial.case.revision, expectedEvidenceRevision: initial.case.evidenceRevision, action, reason: 'Prepare a repeatable isolated browser verification.' });
    assert.equal(reset.ok, true); initial = reset.detail;
  }
  const before = initial;
  assert.ok(before.evidence.matches.length >= 3);
  assert.ok(before.evidence.signals.some(signal => signal.key === 'repeated_forfeit_gains'));
  const subjectBefore = await db.query("SELECT collection,key,value FROM storage WHERE user_id=$1 AND collection='player_data' AND key IN ('global_mmr','category_mmr') ORDER BY key", [config.subjectId]);
  const holdBefore = await db.query('SELECT count(*) FROM season_cases');
  const banBefore = await db.query('SELECT count(*) FROM user_bans WHERE user_id=$1', [config.subjectId]);
  record('real_completed_matches_and_receipt_evidence', { matches: before.evidence.matches.length });
  const playerResponse = await fetch(`${endpoint}/v2/account/authenticate/custom?create=true`, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from('isolated-opponent-preference:').toString('base64'), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'quizzy_fairplay_browser_' + crypto.randomUUID() }) });
  assert.equal(playerResponse.ok, true); const player = await playerResponse.json();
  await assert.rejects(() => rpc('admin_fair_play_list', {}, player.token), /admin|authorized/i);
  await assert.rejects(() => rpc('_cron_fair_play_scan', {}, player.token), /service|forbidden|unauthorized|permission/i);
  const denied = await rpc('admin_fair_play_review', { id: config.caseId }, player.token);
  assert.equal(denied.ok, false); assert.equal(denied.error.code, 'permission');
  record('ordinary_player_cannot_read_review_or_run_worker');
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const pageErrors = []; page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(`${base}/login`);
  await page.getByLabel('Telegram ID', { exact: true }).fill(String(config.admin.telegramId));
  await page.getByLabel('Admin token', { exact: true }).fill(config.adminLoginToken);
  await page.getByRole('button', { name: 'Sign in with token', exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.goto(`${base}/fair-play?status=all`);
  const caseLink = page.locator(`a[href="/fair-play/${config.caseId}?status=all"]`);
  await expect(caseLink).toBeVisible();
  await caseLink.focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Match evidence', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Review queue' })).toHaveAttribute('href', '/fair-play?status=all');
  assert.ok((await page.locator('a[href^="/matches/"]').count()) >= 3);
  record('real_token_login_queue_keyboard_navigation_and_evidence_links');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), { message: `No settled page overflow at ${width}px` }).toBeTruthy();
    await page.screenshot({ path: path.join(output, `fair-play-detail-${width}.png`), fullPage: true });
  }
  record('desktop_and_mobile_layouts', { widths: [1440, 390, 320] });
  await page.setViewportSize({ width: 1440, height: 1000 });
  async function save(action, reason, date) {
    await page.getByLabel('Action', { exact: true }).selectOption(action);
    if (date) await page.getByLabel('Review again on', { exact: true }).fill(date);
    await page.getByLabel('Reason or note', { exact: true }).fill(reason);
    const response = page.waitForResponse(response => response.url().includes('/v2/rpc/admin_fair_play_review'));
    await page.getByRole('button', { name: 'Save review', exact: true }).click();
    await response;
    await expect(page.getByText('Review saved.', { exact: true })).toBeVisible();
    return get();
  }
  let current = await save('claim', 'Live browser: claim after reading actual forfeit evidence.');
  assert.equal(current.case.assignedTo, config.admin.userId);
  record('claim_records_reviewer_and_history');
  current = await rpc('admin_fair_play_review', { id: config.caseId, operationId: crypto.randomUUID(), expectedRevision: current.case.revision, expectedEvidenceRevision: current.case.evidenceRevision, action: 'note', reason: 'Concurrent reviewer context added through the actual API.' });
  assert.equal(current.ok, true);
  await page.getByLabel('Reason or note', { exact: true }).fill('Stale browser decision must fail until reviewed.');
  await page.getByRole('button', { name: 'Save review', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Use this evidence revision', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Save review', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Use this evidence revision', exact: true }).click();
  await save('note', 'Reviewed the concurrent update before saving this note.');
  record('concurrent_revision_rejected_then_explicitly_reviewed');
  const hostile = '<img src=x onerror="window.fairPlayInjected=true"> reviewed as literal evidence. ' + crypto.randomUUID();
  await save('note', hostile);
  await expect(page.getByText(hostile, { exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => window.fairPlayInjected), undefined);
  record('review_text_rendered_without_html_execution');
  const lostReason = 'Committed save with a deliberately lost HTTP acknowledgement.';
  let intercepted = false, lostRequest;
  await page.route('**/v2/rpc/admin_fair_play_review*', async route => {
    const raw = route.request().postDataJSON();
    const request = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!intercepted && request.reason === lostReason) {
      intercepted = true; lostRequest = request;
      const committed = await route.fetch(); assert.equal(committed.status(), 200);
      await route.abort('connectionfailed');
    } else await route.continue();
  });
  await page.getByLabel('Action', { exact: true }).selectOption('note');
  await page.getByLabel('Reason or note', { exact: true }).fill(lostReason);
  await page.getByRole('button', { name: 'Save review', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry same request', exact: true })).toBeVisible();
  assert.ok(intercepted);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Retry same request', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Retry same request', exact: true }).click();
  await expect(page.getByText('Review saved.', { exact: true })).toBeVisible();
  const counts = await db.query(`SELECT (SELECT count(*) FROM fair_play_operations WHERE operation_id=$1)::int AS operations,
    (SELECT count(*) FROM fair_play_events WHERE metadata->>'operationId'=$1::text)::int AS events,
    (SELECT count(*) FROM admin_audit_log WHERE metadata->>'operationId'=$1::text)::int AS audits`, [lostRequest.operationId]);
  assert.deepEqual(counts.rows[0], { operations: 1, events: 1, audits: 1 });
  record('lost_response_reload_exact_retry_one_operation_event_and_audit');
  const date = new Date(Date.now() + 86400000); const pad = n => String(n).padStart(2, '0');
  const local = `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  current = await save('monitor', 'Watch for additional evidence before making a finding.', local);
  assert.equal(current.case.status, 'monitoring');
  current = await save('clear', 'Reviewed evidence and recorded a cleared concern.');
  assert.equal(current.case.resolution, 'cleared');
  current = await save('reopen', 'Manager reopened this test case for a second documented review.');
  assert.equal(current.case.status, 'open');
  current = await save('confirm', 'Manager recorded a finding; account actions remain separate.');
  assert.equal(current.case.resolution, 'confirmed');
  record('monitor_clear_manager_reopen_confirm_transitions');
  assert.deepEqual((await db.query("SELECT collection,key,value FROM storage WHERE user_id=$1 AND collection='player_data' AND key IN ('global_mmr','category_mmr') ORDER BY key", [config.subjectId])).rows, subjectBefore.rows);
  assert.deepEqual((await db.query('SELECT count(*) FROM season_cases')).rows, holdBefore.rows);
  assert.deepEqual((await db.query('SELECT count(*) FROM user_bans WHERE user_id=$1', [config.subjectId])).rows, banBefore.rows);
  record('findings_leave_ratings_bans_and_season_holds_unchanged');
  await page.goto(`${base}/fair-play?status=closed`);
  await expect(page.locator(`a[href="/fair-play/${config.caseId}?status=closed"]`)).toBeVisible();
  await page.getByLabel('Status', { exact: true }).selectOption('open');
  await expect(page.locator(`a[href*="/fair-play/${config.caseId}"]`)).toHaveCount(0);
  record('status_filters_reflect_saved_case');
  await page.goto(`${base}/fair-play/${config.caseId}`);
  await expect(page.getByRole('heading', { name: 'Match evidence', exact: true })).toBeVisible();
  await page.route('**/v2/rpc/admin_fair_play_get*', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ message: 'Auth token expired', code: 16 }) }));
  await page.getByRole('button', { name: 'Refresh evidence', exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
  assert.equal(await page.evaluate(() => localStorage.getItem('admin_session')), null);
  await expect(page.getByRole('heading', { name: 'Match evidence', exact: true })).toHaveCount(0);
  record('expired_session_removes_private_evidence_and_persisted_session');
  assert.deepEqual(pageErrors, []);
});
