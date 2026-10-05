const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = (process.env.CLIENT_TEST_URL || 'http://localhost:5200') + '/tests/saved-challenge-harness.html';
async function setup(t, query = '', viewport = { width: 390, height: 844 }) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught feature errors'));
  await page.goto(base + '?' + query); await page.waitForFunction(() => window.savedChallengeFixture); await page.evaluate(() => document.fonts.ready);
  return page;
}
test('anytime is the default, works for offline friends and live stays available for online friends', async t => {
  const page = await setup(t, 'screen=mode');
  await expect(page.getByRole('button', { name: /Play anytime/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Play live/ })).toBeDisabled();
  await page.getByRole('button', { name: 'Play & send', exact: true }).click();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.find(call => call.name === 'submit-mode').payload.mode), 'anytime');
  await page.goto(base + '?screen=mode&online');
  await page.getByRole('button', { name: /Play live/ }).click();
  await page.getByRole('button', { name: 'Send challenge', exact: true }).click();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.find(call => call.name === 'submit-mode').payload.mode), 'live');
});
test('own finished attempt waits without exposing the friend score or answers', async t => {
  const page = await setup(t, 'state=waiting');
  await expect(page.getByRole('heading', { name: 'Your attempt is complete' })).toBeVisible();
  await expect(page.locator('.saved-versus > div').first().locator('b')).toHaveText('280');
  await expect(page.locator('.saved-score-hidden')).toHaveCount(1);
  await page.locator('.saved-review__item').first().locator('summary').click();
  await expect(page.locator('.saved-review__item').first().locator('.saved-review__answers p')).toHaveCount(1);
  assert.equal(await page.locator('body').innerText().then(text => text.includes('420')), false);
  await expect(page.getByRole('button', { name: 'Play again', exact: true })).toHaveCount(0);
});
test('lost answer responses retain the same selection and recover without score duplication', async t => {
  const page = await setup(t, 'state=question');
  await page.evaluate(() => { window.savedChallengeFixture.loseNextAnswer = true; });
  await page.getByRole('button', { name: /I have visited Samarkand twice/ }).click();
  await expect(page.getByRole('button', { name: 'Retry saved answer', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Retry saved answer', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Correct!', exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.getStore().details[window.savedChallengeFixture.getChallenge().id].myAttempt.score), 140);
  const choices = await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'answer').map(call => call.payload.answerIndex));
  assert.deepEqual(choices, [0, 0]);
  await expect(page.getByRole('button', { name: 'Next question', exact: true })).toBeEnabled({ timeout: 5000 });
  await page.getByRole('button', { name: 'Next question', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Which sentence describes an action in progress?' })).toBeVisible();
});
test('generic network Retry acknowledges an already decoded essential image after its first readiness request fails', async t => {
  const page = await setup(t, 'state=media&fail-media');
  await expect(page.locator('.saved-notice').getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
  await page.locator('.saved-notice').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose the sentence that uses the present perfect correctly.' })).toBeVisible();
  const calls = await page.evaluate(() => window.savedChallengeFixture.calls);
  assert.equal(calls.filter(call => call.name === 'question_image').length, 1, 'Decoded readiness is reused');
  assert.deepEqual(calls.filter(call => call.payload.operation === 'media_ready').map(call => call.payload.mediaStatus), ['ready', 'ready']);
  await expect(page.getByRole('button', { name: /I have visited Samarkand twice/ })).toBeEnabled();
});
test('final results compare both answers, explanations and offer a fresh rematch', async t => {
  const page = await setup(t, 'state=final');
  await expect(page.getByRole('heading', { name: 'Dilnoza won' })).toBeVisible();
  await expect(page.locator('.saved-versus > div').last().locator('b')).toHaveText('420');
  await page.locator('.saved-review__item').nth(1).locator('summary').click();
  await expect(page.locator('.saved-review__item').nth(1).locator('.saved-review__answers p')).toHaveCount(2);
  await expect(page.locator('.saved-review__item').nth(1).locator('.saved-explanation')).toContainText('past participle');
  await page.getByRole('button', { name: 'Play again', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ready to play first' })).toBeVisible();
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'create').length), 1);
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.calls.filter(call => call.payload.operation === 'start').length), 0);
});
test('direct links recover on reload and Back goes to the challenge hub', async t => {
  const page = await setup(t, 'state=question&persist');
  const before = await page.evaluate(() => window.savedChallengeFixture.getChallenge().myAttempt.question.answerDeadlineMs);
  await page.reload();
  await page.waitForFunction(() => window.savedChallengeFixture);
  assert.equal(await page.evaluate(() => window.savedChallengeFixture.getChallenge().myAttempt.question.answerDeadlineMs), before);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Leave this attempt?' })).toBeVisible();
  await page.getByRole('button', { name: 'Leave attempt', exact: true }).click();
  await expect(page.locator('#saved-challenges-screen')).toBeVisible();
  assert.equal(await page.evaluate(() => location.hash), '#/challenges');
});
test('long Uzbek text fits narrow phones, desktop, and the mode dialog restores focus', async t => {
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    for (const query of ['screen=hub', 'state=pending', 'state=question', 'state=final', 'screen=mode']) {
      const page = await setup(t, query + '&lang=uz&long', viewport);
      await expect(page.locator('h1,h2').first()).toBeVisible();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, JSON.stringify({ query, viewport }));
      if (query === 'state=pending') { await expect(page.getByRole('button', { name: 'O‘yinni boshlash', exact: true })).toBeInViewport(); await expect(page.locator('.saved-deadline')).toHaveText('3 kun ichida boshlang'); }
      if (query === 'state=final') {
        const scores = await page.locator('.saved-versus > div > b').evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().top));
        assert.ok(Math.abs(scores[0] - scores[1]) < 1, 'Comparison scores align even with a long player name');
      }
      await page.close();
    }
  }
  const page = await setup(t, 'screen=mode');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Challenge friend' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Challenge friend' })).toBeFocused();
});
