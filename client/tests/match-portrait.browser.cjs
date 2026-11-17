const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

async function setup(t, query = '?app&round') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught match errors'));
  await page.clock.install();
  await page.goto(base + '/tests/match-sequence-harness.html' + query);
  await page.waitForSelector(query.includes('round') ? '.duel-portrait' : '.match-sequence-player__portrait');
  await page.evaluate(() => document.fonts.ready);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
  return page;
}

async function equip(page, frame) {
  await page.evaluate(frame => window.matchSequenceFixture.cosmetics(frame, 'open_library'), frame);
  await expect(page.locator('.profile-frame-artwork').first()).toHaveAttribute('data-artwork', frame);
  await page.locator('.profile-frame-artwork img, .duel-avatar img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
}

async function geometry(page, selector) {
  return page.locator(selector).evaluateAll(nodes => nodes.map(node => {
    const face = node.querySelector('.duel-avatar') || node;
    const aperture = node.querySelector('.progression-portrait__aperture') || face;
    const image = face.querySelector('img');
    const frame = node.querySelector('.profile-frame-artwork');
    const rect = element => {
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
    };
    return { face: rect(face), aperture: rect(aperture), image: image ? rect(image) : null,
      frame: frame ? rect(frame) : null, border: getComputedStyle(face).borderWidth };
  }));
}

function assertCentered(rows, label) {
  assert.equal(rows.length, 2, label);
  for (const row of rows) {
    assert.ok(row.image && row.frame, label + ': photo and frame both exist');
    for (const rect of [row.face, row.image]) {
      assert.ok(Math.abs(rect.width - row.aperture.width) < .5 && Math.abs(rect.height - row.aperture.height) < .5
        && Math.abs(rect.cx - row.aperture.cx) < .5 && Math.abs(rect.cy - row.aperture.cy) < .5,
      label + ': the photo fills its opening without overflowing: ' + JSON.stringify(row));
    }
    assert.ok(Math.abs(row.frame.cx - row.image.cx) < .5 && Math.abs(row.frame.cy - row.image.cy) < .5, label + ': frame and photo stay concentric');
    assert.equal(row.border, '0px', label + ': no second avatar border consumes the frame opening');
  }
}

test('every frame keeps the actual match photo centered with the real app styles in either load order', async t => {
  const page = await setup(t);
  const frames = await page.evaluate(() => window.matchSequenceFixture.frames);
  assert.equal(new Set(frames).size, 36);
  await page.evaluate(() => {
    const f = window.matchSequenceFixture;
    f.start(); f.release(); f.game.getState().consumePendingQuestion();
  });
  await page.clock.runFor(2100);
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const order of ['app', 'match-styles-last']) {
      if (order === 'match-styles-last') await page.evaluate(() => {
        for (const style of document.querySelectorAll('style[data-vite-dev-id]')) {
          if (style.dataset.viteDevId.endsWith('/styles/match-live.css')) document.head.append(style);
        }
      });
      for (const frame of frames) {
        await equip(page, frame);
        assertCentered(await geometry(page, '.duel-portrait'), `${frame}, ${width}×${height}, ${order}`);
      }
    }
  }
});

test('every equipped frame travels with its photo from the introduction into the match', async t => {
  const page = await setup(t, '?app');
  const frames = await page.evaluate(() => window.matchSequenceFixture.frames);
  for (const frame of frames) {
    await page.evaluate(() => {
      const f = window.matchSequenceFixture;
      f.game.setState({ phase: 'countdown', currentQuestion: null, roundIntro: null, lastReveal: null,
        countdown: 20, countdownStartedAtMs: Date.now() - 2000, countdownEndsAtMs: Date.now() + 18000 });
    });
    await equip(page, frame);
    const origin = await geometry(page, '.match-sequence-player__portrait');
    await page.evaluate(() => window.matchSequenceFixture.round(1));
    await expect(page.locator('.match-handoff')).toHaveCount(2);
    await page.evaluate(() => document.querySelectorAll('.match-handoff > :first-child').forEach(node => {
      for (const animation of node.getAnimations()) { animation.pause(); animation.currentTime = 0; }
    }));
    await page.locator('.match-handoff img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
    const start = await geometry(page, '.match-handoff > :first-child');
    assertCentered(start, frame + ': start of flight');
    start.forEach((row, index) => assert.ok(Math.abs(row.face.cx - origin[index].face.cx) < 1
      && Math.abs(row.face.cy - origin[index].face.cy) < 1 && Math.abs(row.face.width - origin[index].face.width) < 1,
    frame + ': flight starts at the actual introduction portrait'));
    assert.equal(await page.locator('.duel-scoreboard .duel-portrait__frame').evaluateAll(nodes => nodes.every(node => getComputedStyle(node).visibility === 'hidden')), true,
      frame + ': no stationary duplicate frame remains at the destination');
    await page.evaluate(() => document.querySelectorAll('.match-handoff > :first-child').forEach(node => {
      for (const animation of node.getAnimations()) animation.currentTime = Number(animation.effect.getTiming().duration) / 2;
    }));
    assertCentered(await geometry(page, '.match-handoff > :first-child'), frame + ': middle of flight');
    await page.clock.runFor(500);
    await expect(page.locator('.match-handoff')).toHaveCount(0);
    await expect(page.locator('.duel-portrait__frame').first()).toBeVisible();
    assertCentered(await geometry(page, '.duel-portrait'), frame + ': landed');
  }
});

test('a frame arriving during a photo flight restores the complete portrait instead of splitting it', async t => {
  const page = await setup(t, '?app');
  await page.evaluate(() => window.matchSequenceFixture.progression.setState({ publicPlayers: {} }));
  await expect(page.locator('.profile-frame-artwork')).toHaveCount(0);
  await page.evaluate(() => window.matchSequenceFixture.round(1));
  await expect(page.locator('.match-handoff')).toHaveCount(2);
  await page.evaluate(() => document.querySelectorAll('.match-handoff > :first-child').forEach(node => {
    for (const animation of node.getAnimations()) animation.pause();
  }));
  await equip(page, 'laurel_crest');
  await page.clock.runFor(16);
  assert.equal(await page.locator('.match-handoff .duel-avatar, .match-handoff > .duel-avatar').count(), 0,
    'A stale photo must stop flying as soon as its frame changes');
  await expect(page.locator('.duel-scoreboard .duel-portrait__frame').first()).toBeVisible();
  assertCentered(await geometry(page, '.duel-scoreboard .duel-portrait'), 'late frame');
});

test('missing artwork, resized viewports and reduced motion preserve complete portraits', async t => {
  const page = await setup(t, '?app');
  await page.route('**/assets/frames-v2/laurel_crest-*.svg*', route => route.abort());
  await page.evaluate(() => window.matchSequenceFixture.cosmetics('laurel_crest', 'open_library'));
  await expect(page.locator('.profile-frame-artwork > svg')).toHaveCount(2);
  await page.evaluate(() => window.matchSequenceFixture.round(1));
  await expect(page.locator('.duel-scoreboard .profile-frame-artwork > svg')).toHaveCount(2);
  await expect(page.locator('.match-handoff .duel-avatar')).toHaveCount(0);
  await expect(page.locator('.duel-scoreboard .profile-frame-artwork > svg').first()).toBeVisible();
  assertCentered(await geometry(page, '.duel-scoreboard .duel-portrait'), 'missing artwork');
  await page.clock.runFor(500);
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ phase: 'countdown', roundIntro: null }));
  await equip(page, 'solar_halo');
  await page.evaluate(() => window.matchSequenceFixture.round(1));
  await expect(page.locator('.match-handoff .profile-frame-artwork')).toHaveCount(2);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator('.match-handoff')).toHaveCount(0);
  await expect(page.locator('.duel-scoreboard .profile-frame-artwork').first()).toBeVisible();
  assertCentered(await geometry(page, '.duel-scoreboard .duel-portrait'), 'cancelled flight');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => window.matchSequenceFixture.game.setState({ phase: 'countdown', roundIntro: null }));
  await expect(page.locator('.match-sequence-player__portrait')).toHaveCount(2);
  await page.evaluate(() => window.matchSequenceFixture.round(1));
  await expect(page.locator('.match-handoff')).toHaveCount(0);
  assertCentered(await geometry(page, '.duel-scoreboard .duel-portrait'), 'reduced motion');
});
