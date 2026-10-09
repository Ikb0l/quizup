const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.ADMIN_TEST_URL || 'http://127.0.0.1:3001';
const evidence = process.env.CHAMPIONSHIP_ADMIN_EVIDENCE || '/tmp/championship-admin-evidence';
require('node:fs').mkdirSync(evidence, { recursive: true });
async function fixture(t, event = 'inviting', extra = '', width = 1280) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 960 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', e => errors.push(e.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${base}/tests/season-harness.html?state=finalized&tab=championship&championship=${event}&${extra}`);
  await expect(page.getByRole('heading', { name: 'From the season to the final' })).toBeVisible();
  return page;
}
async function fits(page) { assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)); }
test('event setup is complete in both languages and readable at desktop and mobile widths', async t => {
  const page = await fixture(t, 'draft'); await expect(page.getByLabel('Event title (UZ)')).toHaveValue('Kuzgi jonli final');
  await expect(page.getByRole('button', { name: 'Review and publish event' })).toBeEnabled();
  for (const width of [1280, 390, 320]) { await page.setViewportSize({ width, height: 960 }); await fits(page); await page.screenshot({ path: `${evidence}/setup-${width}.png`, fullPage: true }); }
  await page.getByRole('button', { name: 'Review and publish event' }).click();
  await expect(page.getByRole('dialog', { name: 'Publish event details' })).toBeVisible();
  await page.getByLabel('Decision reason').fill('Venue and event rules confirmed');
  await page.getByRole('button', { name: 'Publish event details', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByRole('heading', { name: 'Event at a glance' })).toBeVisible();
});
test('qualification verification updates the invitation and has usable narrow layouts', async t => {
  const page = await fixture(t); await page.screenshot({ path: `${evidence}/event-1280.png`, fullPage: true });
  await page.getByRole('button', { name: 'Qualification', exact: true }).click();
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Verify and update invitations' })).toBeDisabled();
  await page.getByLabel('Decision reason').fill('Student identity verified'); await page.getByRole('button', { name: 'Verify and update invitations' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByText('invited', { exact: true })).toBeVisible();
  for (const width of [1280, 390, 320]) { await page.setViewportSize({ width, height: 960 }); await fits(page); await page.screenshot({ path: `${evidence}/roster-${width}.png`, fullPage: true }); }
});
test('live results enforce unique places, publish reviewed finishes and record a prize handover', async t => {
  const page = await fixture(t, 'check_in'); await page.getByRole('button', { name: 'Final results', exact: true }).click();
  await page.getByLabel('Finish place for Aziza Karimova').fill('1'); await page.getByLabel('Finish place for Jamshid Aliyev').fill('1');
  await expect(page.getByRole('button', { name: 'Review 2 final results' })).toBeDisabled(); await page.getByLabel('Finish place for Jamshid Aliyev').fill('2');
  await page.screenshot({ path: `${evidence}/results-editor-1280.png`, fullPage: true }); await page.getByRole('button', { name: 'Review 2 final results' }).click();
  await page.getByLabel('Decision reason').fill('Official event results signed'); await page.getByRole('button', { name: 'Publish final results', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Official final results' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 960 }); await fits(page); await page.screenshot({ path: `${evidence}/results-390.png`, fullPage: true });
  await page.getByRole('button', { name: 'Prize delivery', exact: true }).click(); await page.getByRole('button', { name: 'Record handover', exact: true }).click();
  await page.getByLabel('Decision reason').fill('Handover reference FINAL-001'); await page.getByRole('dialog').getByRole('button', { name: 'Record handover' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByText('fulfilled', { exact: true })).toBeVisible();
});
test('source correction disables event transitions and roster changes', async t => {
  const page = await fixture(t, 'inviting', 'source-changed'); await expect(page.getByRole('button', { name: 'Open check-in', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Qualification', exact: true }).click(); await expect(page.getByRole('button', { name: 'Verify', exact: true })).toHaveCount(0);
});
test('view-only role cannot fetch or reveal private qualification records', async t => {
  const page = await fixture(t, 'inviting', 'view-only', 320); await page.getByRole('button', { name: 'Qualification', exact: true }).click();
  await expect(page.getByText('Private qualification review requires seasons.review permission.')).toBeVisible(); await fits(page);
});

test('online setup supports standard and custom brackets, private topics, and organizer controls', async t => {
  const page = await fixture(t, 'draft', 'online');
  for (const size of [8,16,32,64,128]) { await page.getByLabel('Tournament places', {exact:true}).selectOption(String(size)); await expect(page.getByLabel('Tournament places', {exact:true})).toHaveValue(String(size)); }
  await page.getByLabel('Tournament places', {exact:true}).selectOption('custom'); await page.getByLabel('Custom invitation limit').fill('100');
  await expect(page.getByText('Uses a 128-slot bracket.', {exact:false})).toBeVisible();
  await page.getByLabel('Bracket format').selectOption('double_elimination'); await expect(page.getByLabel('Reset the grand final', {exact:false})).toBeVisible();
  await page.getByLabel('Start control').selectOption('manual'); await page.getByLabel('Result publication').selectOption('review');
  await expect(page.getByLabel('Start grace period (minutes)')).toHaveCount(0);
  await expect(page.getByLabel('Final question topic').locator('option')).toHaveText(['Choose a topic','Reserved final bank']);
  await expect(page.getByLabel('Venue (EN)', {exact:true})).toHaveCount(0);
  for (const width of [1280,390,320]) { await page.setViewportSize({width,height:960}); await fits(page); await page.screenshot({path:`${evidence}/online-setup-${width}.png`,fullPage:true}); }
});
test('online result review links to recorded games and excludes manual placement inputs', async t => {
  const page = await fixture(t, 'check_in', 'online&legacy'); await page.getByRole('button',{name:'Final results',exact:true}).click();
  await expect(page.getByRole('link',{name:'Review bracket and recorded matches',exact:false})).toHaveAttribute('href','/tournaments/66666666-6666-4666-8666-666666666666');
  await expect(page.getByRole('button',{name:'Publish recorded tournament results',exact:true})).toBeVisible(); await expect(page.getByLabel('Finish place', {exact:false})).toHaveCount(0);
  await page.setViewportSize({width:390,height:960}); await fits(page); await page.screenshot({path:`${evidence}/online-review-390.png`,fullPage:true});
});

test('managed finals expose schedule controls and one linked result approval', async t => {
  const page = await fixture(t, 'draft', 'online');
  await page.getByText('Schedule, check-in and appeals', {exact:true}).click();
  await page.getByLabel('Event schedule').selectOption('multi_day');
  await expect(page.getByLabel('Daily opening')).toHaveValue('09:00');
  await expect(page.getByLabel('Event timezone', {exact:true})).toHaveCount(1);
  await expect(page.getByLabel('Publish results', {exact:true})).toHaveCount(0);
  for (const width of [1280,390,320]) { await page.setViewportSize({width,height:960}); await fits(page); await page.screenshot({path:`${evidence}/managed-schedule-${width}.png`,fullPage:true}); }
  await page.goto(`${base}/tests/season-harness.html?state=finalized&tab=championship&championship=check_in&online`);
  await page.getByRole('button',{name:'Final results',exact:true}).click();
  await expect(page.getByRole('button',{name:'Publish recorded tournament results',exact:true})).toHaveCount(0);
  await expect(page.getByText('Medals and prize records are then created automatically.',{exact:false})).toBeVisible();
});
