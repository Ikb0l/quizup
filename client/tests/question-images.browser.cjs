const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5301';
async function setup(t, width = 390, height = 844) {
 const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) }); t.after(() => browser.close());
 const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
 const errors = []; page.on('pageerror', e => errors.push(e.message)); t.after(() => assert.deepEqual(errors, []));
 await page.clock.install(); await page.goto(base + '/tests/match-sequence-harness.html?read');
 await page.waitForFunction(() => window.matchSequenceFixture); await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
 return page;
}
test('image is visible during reading, choices remain gated and fit a 320px phone', async t => {
 const page = await setup(t, 320, 568);
 await page.evaluate(() => window.matchSequenceFixture.image());
 await expect(page.locator('.question-image img')).toBeVisible();
 await expect(page.locator('.duel-answer')).toHaveCount(0);
 await page.clock.runFor(1900); await expect(page.locator('.duel-answer')).toHaveCount(0);
 await page.clock.runFor(100); await page.evaluate(() => window.matchSequenceFixture.release());
 await expect(page.locator('.duel-answer')).toHaveCount(4);
 const bounds = await page.evaluate(() => {
  const image = document.querySelector('.question-image').getBoundingClientRect();
  const answers = [...document.querySelectorAll('.duel-answer')].map(el => { const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom}; });
  return { overflow: document.documentElement.scrollWidth > innerWidth, image: { height: image.height, bottom: image.bottom }, answers, height: innerHeight };
 });
 assert.equal(bounds.overflow, false); assert.ok(bounds.image.height >= 80);
 assert.equal(bounds.answers[0].y, bounds.answers[1].y, 'two answers per row');
 assert.ok(bounds.answers.every(a => a.height >= 44 && a.bottom <= bounds.height && a.y >= bounds.image.bottom));
 assert.equal(await page.evaluate(() => window.matchSequenceFixture.imageRequests), 1, 'release reuses the image');
});
test('image expansion supports Escape and restores focus; failures can retry', async t => {
 const page = await setup(t);
 await page.evaluate(() => window.matchSequenceFixture.image('retry'));
 await expect(page.getByText('Image could not load')).toBeVisible();
 await page.getByRole('button', {name:'Try again',exact:true}).click();
 const open = page.getByRole('button', {name:'Enlarge question image'});
 await expect(open.locator('img')).toBeVisible(); await open.click();
 await expect(page.locator('dialog.question-image-dialog')).toBeVisible();
 await page.keyboard.press('Escape'); await expect(page.locator('dialog.question-image-dialog')).toHaveCount(0); await expect(open).toBeFocused();
 assert.equal(await page.evaluate(() => window.matchSequenceFixture.imageRequests), 2);
});
test('portrait and landscape images remain uncropped; subsequent text questions clear the image', async t => {
 const page = await setup(t, 390, 700);
 for (const size of [[400,1000],[1200,400]]) {
  await page.evaluate(([w,h]) => window.matchSequenceFixture.image('ok',w,h), size);
  await expect(page.locator('.question-image img')).toBeVisible();
  assert.equal(await page.locator('.question-image img').evaluate(img => getComputedStyle(img).objectFit), 'contain');
 }
 await page.evaluate(() => window.matchSequenceFixture.read(false, 9));
 await expect(page.locator('.question-image')).toHaveCount(0);
 await expect(page.locator('.duel-question--image')).toHaveCount(0);
});
