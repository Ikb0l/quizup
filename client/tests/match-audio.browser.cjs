const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
test('a real answer tap uses the supplied short click and respects mute on the next answer', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    window.startedCues = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > .05) window.startedCues.push(this.buffer.duration);
      return start.apply(this, args);
    };
  });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=game');
  await page.waitForLoadState('networkidle');
  await page.locator('.duel-answer').first().click();
  await expect.poll(() => page.evaluate(() => window.startedCues.length)).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('mobile-qa-reveal')));
  await expect.poll(() => page.evaluate(() => window.startedCues.length)).toBe(2);
  const cues = await page.evaluate(() => window.startedCues);
  assert.ok(cues[0] > .05 && cues[0] < .25, JSON.stringify(cues));
  assert.ok(cues[1] > 1 && cues[1] < 1.5, JSON.stringify(cues));
  const assets = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname));
  for (const name of ['click', 'answer-correct', 'answer-wrong', 'question-reveal', 'countdown', 'time-warning', 'timeout', 'draw']) assert.ok(assets.includes('/sounds/quizup/' + name + '.mp3'));
  assert.equal(assets.some(path => path.startsWith('/music/')), false);
  await page.evaluate(() => window.dispatchEvent(new Event('mobile-qa-muted-next')));
  await page.locator('.duel-answer').first().click();
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.startedCues.length), 2);
});
