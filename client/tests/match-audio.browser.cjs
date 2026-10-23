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
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=game&music=off&effects=on');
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


test('muted answer effects do not disable independently enabled match music', async t => {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.addInitScript(() => {
    window.musicElements = [];
    const NativeAudio = window.Audio;
    window.Audio = function (...args) { const audio = new NativeAudio(...args); window.musicElements.push(audio); return audio; };
    window.Audio.prototype = NativeAudio.prototype;
  });
  await page.goto((process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/mobile-layout-harness.html?scenario=game&music=on&effects=off');
  await page.waitForLoadState('networkidle');
  await page.locator('.duel-answer').first().click();
  await expect(page.locator('.duel-answer--selected')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.musicElements.filter(audio => audio.src.includes('/music/quizup/') && !audio.paused).length)).toBe(1);
  const assets = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname));
  assert.equal(assets.some(path => path.startsWith('/sounds/quizup/')), false);
  await page.evaluate(() => window.dispatchEvent(new Event('mobile-qa-muted-next')));
  await page.locator('.duel-answer').first().click();
  assert.equal(await page.evaluate(() => window.musicElements.filter(audio => audio.src.includes('/music/quizup/') && !audio.paused).length), 1);
});
