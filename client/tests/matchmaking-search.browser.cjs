const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5303';
const browserOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {};

test('Resume failure exposes retry without a topic and retries the existing match', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  await page.goto(`${base}/tests/matchmaking-search-harness.html?screen=error&resume=true`);
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();await expect(retry).toBeEnabled();
  await retry.click();
  assert.deepEqual(await page.evaluate(() => window.matchmakingSearchFixture.calls), ['resume:resumable-match']);
});

test('waiting for a human keeps rating and explicit bot controls readable on small screens', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const viewport of [{ width: 320, height: 568 }, { width: 667, height: 375 }, { width: 1280, height: 800 }]) {
    for (const language of ['en', 'uz']) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/tests/matchmaking-search-harness.html?elapsed=65&lang=${language}`);
    await expect(page.getByRole('heading')).toBeVisible();
    await expect(page.locator('.opponent-search__notice')).toContainText('MMR');
    await page.evaluate(() => document.fonts.ready);
    const bot = page.getByRole('button', { name: /bot/i });
    const cancel = page.getByRole('button', { name: language === 'uz' ? 'Bekor qilish' : 'Cancel', exact: true });
    await expect(bot).toBeInViewport();
    await expect(cancel).toBeInViewport();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'search has horizontal overflow');
    assert.ok(await page.getByRole('button').evaluateAll(buttons => buttons.every(button => {
      const bounds = button.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= innerHeight + 1 && bounds.height >= 44;
    })), `${viewport.width}x${viewport.height} ${language}: search actions must remain fully visible`);
    assert.deepEqual(await page.evaluate(() => window.matchmakingSearchFixture.calls), [], 'waiting must never start a bot automatically');
    await bot.click();
    await expect(bot).toBeDisabled();
    assert.deepEqual(await page.evaluate(() => window.matchmakingSearchFixture.calls), ['bot']);
    assert.deepEqual(errors, []);
    await page.close();
    }
  }
});

test('bot invitation is hidden before the published wait threshold', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
  await page.goto(`${base}/tests/matchmaking-search-harness.html?elapsed=5`);
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /bot/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.matchmakingSearchFixture.calls), ['cancel']);
});


test('the world fills the background while the portrait and compact controls stay fixed', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  for (const viewport of [{width:320,height:568},{width:360,height:650},{width:511,height:756},{width:536,height:823},{width:667,height:375},{width:1280,height:800}]) {
    for (const language of ['en', 'uz']) {
      const page = await browser.newPage({ viewport, reducedMotion: 'no-preference' });
      await page.goto(`${base}/tests/matchmaking-search-harness.html?elapsed=10&lang=${language}&topic=General%20Knowledge%3A%20Science`);
      await expect(page.getByRole('heading')).toBeVisible();
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map(img => img.decode())); });
      const bounds = () => page.evaluate(() => [...document.querySelectorAll('.opponent-search__pin, #opponent-search-title, .opponent-search__actions > button')].map(el => {
        const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height];
      }));
      const initial = await bounds();
      assert.equal(initial.length, 3);
      const stable = async () => {
        const after = await bounds();
        after.forEach((box, i) => box.forEach((value, j) => assert.ok(Math.abs(value - initial[i][j]) < 1, `${viewport.width} ${language}: foreground moved`)));
      };
      const issues = await page.evaluate(() => {
        const issues = [];
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const world = rect('.search-world');
        if (world.top !== 0 || world.left !== 0 || Math.abs(world.width - innerWidth) > 1 || Math.abs(world.height - innerHeight) > 1) issues.push('world does not fill the background');
        const areas = ['.opponent-search__topic', '.opponent-search__signal', '.opponent-search__footer'].map(rect);
        areas.forEach((area, i) => areas.slice(i + 1).forEach(other => {
          if (overlap(area, other)) issues.push('foreground areas overlap');
        }));
        const pin = rect('.opponent-search__pin');
        const heading = rect('#opponent-search-title');
        // Portrait layout stacks vertically; landscape puts controls alongside it.
        if (heading.left < pin.right && heading.right > pin.left && heading.top - pin.bottom < 24) issues.push('heading crowds the portrait');
        for (const button of document.querySelectorAll('.opponent-search button:not([hidden])')) {
          const r = button.getBoundingClientRect();
          if (r.top < 0 || r.bottom > innerHeight + 1 || r.height < 44) issues.push('action not fully visible or too small');
        }
        if (document.querySelector('.opponent-search__searching-dots, .opponent-search__you')) issues.push('unwanted label or icon remains');
        const bot = document.querySelector('.opponent-search__bot');
        if (bot.offsetHeight < 44 || bot.offsetHeight > 58 || parseFloat(getComputedStyle(bot).fontSize) > 14) issues.push('bot button is not compact');
        if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('world makes the page overflow');
        return issues;
      });
      assert.deepEqual(issues, [], `${viewport.width}x${viewport.height} ${language}`);
      for (const time of [0, 9000, 18000, 45000, 72000]) {
        await page.evaluate(time => document.getAnimations().forEach(a => { a.pause(); a.currentTime = time; }), time);
        await stable();
      }
      await page.evaluate(() => window.matchmakingSearchFixture.elapsed(65));
      await expect(page.getByRole('button', {name:/bot/i})).toBeInViewport();
      await stable();
      await page.evaluate(() => window.matchmakingSearchFixture.reduced(true));
      await expect(page.locator('.opponent-search')).toHaveAttribute('data-motion', 'reduced');
      await stable();
      assert.equal(await page.locator('.opponent-search').evaluate(el => el.getAnimations({subtree:true}).length), 0);
      await page.close();
    }
  }
});

test('world motion loops seamlessly with staggered pins anchored to the land and pauses in the background', async t => {
  const browser = await chromium.launch({ headless: true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844}, reducedMotion:'no-preference'});
  await page.goto(`${base}/tests/matchmaking-search-harness.html?elapsed=10`);
  await expect(page.locator('.search-world__tile')).toHaveCount(2);
  const sample = time => page.evaluate(time => {
    document.getAnimations().forEach(a => { a.pause(); a.currentTime = time; });
    const tiles = [...document.querySelectorAll('.search-world__tile')];
    const boxes = tiles.map(tile => tile.getBoundingClientRect());
    return {
      x: boxes[0].x, size: boxes[0].width,
      covered: boxes[0].left <= 0 && boxes[1].right >= innerWidth && boxes[0].top <= 0 && boxes[0].bottom >= innerHeight,
      gap: boxes[1].left - boxes[0].right,
      anchors: tiles.flatMap((tile, i) => [...tile.querySelectorAll('.search-world__anchor')].map(pin => {
        const r = pin.getBoundingClientRect(); return [r.x - boxes[i].x, r.y - boxes[i].y];
      })),
      opacity: [...tiles[0].querySelectorAll('.search-world__player')].map(pin => Number(getComputedStyle(pin).opacity)),
      visible: tiles.flatMap(tile => [...tile.querySelectorAll('.search-world__anchor')].map(pin => {
        const r = pin.getBoundingClientRect(); return {id:pin.dataset.pin,x:r.x,y:r.y};
      })).filter(pin => pin.x >= 0 && pin.x < innerWidth).sort((a,b) => Number(a.id) - Number(b.id)),
    };
  }, time);
  const start = await sample(0);
  assert.ok(start.opacity.some(value => value < .05) && start.opacity.some(value => value > .95), 'pins should appear at different times');
  for (const time of [6000, 18000, 45000, 71999]) {
    const next = await sample(time);
    assert.ok(next.covered && Math.abs(next.gap) < 1, 'no ocean/background seam between world tiles');
    assert.ok(Math.abs(next.x - (start.x - start.size * time / 72000)) < 1, 'world should travel steadily eastwards');
    next.anchors.forEach((position, i) => position.forEach((value, j) => assert.ok(Math.abs(value - start.anchors[i][j]) < .1, 'pin drifted away from its map position')));
  }
  const middle = await sample(6000);
  assert.ok(middle.opacity.some((value, i) => Math.abs(value - start.opacity[i]) > .5), 'pins should pop in and fade out');
  const wrapped = await sample(72000);
  assert.deepEqual(wrapped.visible, start.visible, 'world circuit should return seamlessly to the same visible scene');
  await page.reload();
  await expect(page.locator('.opponent-search')).toHaveAttribute('data-motion', 'running');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {configurable:true, value:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('.opponent-search')).toHaveAttribute('data-motion', 'paused');
  assert.ok(await page.locator('.opponent-search').evaluate(el => el.getAnimations({subtree:true}).every(a => a.playState === 'paused')), 'hidden tabs must pause all effects');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {configurable:true, value:false});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('.opponent-search')).toHaveAttribute('data-motion', 'running');
});

test('desktop fits the world vertically without repeating a whole world or exposing a loop gap', async t => {
  const browser = await chromium.launch({ headless:true, ...browserOptions });
  t.after(() => browser.close());
  for (const viewport of [{width:1024,height:768}, {width:1916,height:905}, {width:2560,height:1440}, {width:3440,height:1440}]) {
    const page = await browser.newPage({viewport});
    await page.goto(`${base}/tests/matchmaking-search-harness.html?elapsed=65&lang=uz`);
    await expect(page.locator('.search-world__tile')).toHaveCount(2);
    for (const time of [0, 18000, 45000, 71999, 72000]) {
      const geometry = await page.evaluate(time => {
        document.getAnimations().forEach(a => { a.pause(); a.currentTime = time; });
        const tiles = [...document.querySelectorAll('.search-world__tile')].map(tile => tile.getBoundingClientRect());
        const latitudeY = latitude => tiles[0].top + (0.5 - Math.log(Math.tan(Math.PI/4 + latitude*Math.PI/360))/(2*Math.PI)) * tiles[0].height;
        return {
          width: tiles[0].width, height: tiles[0].height,
          covered: tiles[0].left <= 1 && tiles[1].right >= innerWidth - 1,
          gap: tiles[1].left - tiles[0].right,
          north: latitudeY(83), south: latitudeY(-56),
        };
      }, time);
      assert.ok(Math.abs(geometry.width - viewport.width) < 1, 'one world spans the desktop width');
      assert.ok(geometry.height <= viewport.height * 1.13, 'wide desktop must not increase the vertical zoom');
      assert.ok(geometry.north >= 0 && geometry.south < viewport.height, 'northern and southern populated land remain in frame');
      assert.ok(geometry.covered && Math.abs(geometry.gap) < 1, 'continuous map coverage throughout the circuit');
    }
    await page.evaluate(() => window.matchmakingSearchFixture.countdown());
    await expect(page.locator('.match-sequence-intro')).toBeVisible();
    await page.setViewportSize({width:viewport.width - 20, height:viewport.height - 20});
    await expect(page.locator('.match-handoff')).toHaveCount(0);
    for (const avatar of await page.locator('.match-sequence-intro .duel-avatar').all()) await expect(avatar).toBeVisible();
    await page.close();
  }
});

test('match startup errors explain recovery without runtime traces and lock repeated retries',async t=>{
  const browser=await chromium.launch({headless:true,...browserOptions});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:360,height:650}});
  await page.goto(`${base}/tests/matchmaking-search-harness.html?screen=error`);
  await expect(page.getByRole('alert')).toContainText('A search is still active');
  await expect(page.getByRole('alert')).not.toContainText('index.js');
  await expect(page.getByRole('alert')).not.toContainText('setPlayerGameState');
  const retry=page.getByRole('button',{name:'Retry',exact:true});await retry.click();
  await expect(page.getByRole('button',{name:'Preparing your match…',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Try a practice match'})).toBeDisabled();
  assert.deepEqual(await page.evaluate(()=>window.matchmakingSearchFixture.calls),['retry']);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
});

test('ranked maintenance explains the pause and keeps practice available', async t => {
  const browser = await chromium.launch({headless:true,...browserOptions}); t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:360,height:650}});
  await page.goto(base+'/tests/matchmaking-search-harness.html?screen=error&maintenance');
  await expect(page.getByRole('alert')).toContainText(/maintenance/i);
  await expect(page.getByRole('alert')).not.toContainText('index.js');
  await page.getByRole('button',{name:'Try a practice match'}).click();
  assert.deepEqual(await page.evaluate(()=>window.matchmakingSearchFixture.calls),['practice']);
});

test('every decorative pin tip lands on the actual rendered coastline asset', async t => {
  const browser = await chromium.launch({ headless:true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(`${base}/tests/matchmaking-search-harness.html`);
  await page.locator('.search-world__land').first().evaluate(img => img.decode());
  const points = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1000;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(document.querySelector('.search-world__land'), 0, 0, 1000, 1000);
    return [...document.querySelector('.search-world__tile').querySelectorAll('.search-world__anchor')].map(pin => {
      const x = parseFloat(pin.style.left) * 10, y = parseFloat(pin.style.top) * 10;
      return { id:pin.dataset.pin, alpha:ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data[3] };
    });
  });
  assert.equal(points.length, 24);
  assert.deepEqual(points.filter(point => point.alpha < 200), [], 'pin tips must fall on visible land, not merely approximate geographic coordinates');
});

test('real opponent reveal hands avatars to the intro and gameplay without holding server phases', async t => {
  const browser = await chromium.launch({ headless:true, ...browserOptions });
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844}, reducedMotion:'no-preference'});
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/tests/matchmaking-search-harness.html?elapsed=65`);
  await expect(page.locator('.search-world')).toBeVisible();
  await page.evaluate(() => window.matchmakingSearchFixture.found());
  await expect(page.locator('.search-world')).toBeVisible();
  await expect(page.getByRole('button', {name:/bot/i})).toBeDisabled();
  await expect(page.locator('.match-handoff')).toHaveCount(0);
  await page.evaluate(() => window.matchmakingSearchFixture.countdown());
  await expect(page.locator('.match-sequence-intro')).toBeVisible();
  await expect(page.locator('.match-handoff[data-stage="discovery"]')).toHaveCount(1);
  await expect(page.locator('.match-handoff__portrait--opponent img')).toHaveAttribute('src', /fox/);
  await expect(page.locator('.match-sequence-player--lower')).toContainText('Real opponent');
  await expect(page.locator('.match-handoff')).toHaveCount(0, {timeout:2000});
  await page.evaluate(() => window.matchmakingSearchFixture.round());
  await expect(page.locator('.match-handoff[data-stage="gameplay"]')).toHaveCount(2);
  await page.evaluate(() => window.matchmakingSearchFixture.question());
  await expect(page.getByRole('heading', {name:'The first question is ready'})).toBeVisible();
  await expect(page.locator('.match-handoff')).toHaveCount(0);
  assert.deepEqual(errors, []);
});

test('reduced motion and fast question packets skip or cancel discovery without hiding avatars', async t => {
  const browser = await chromium.launch({ headless:true, ...browserOptions });
  t.after(() => browser.close());
  for (const reducedMotion of ['reduce', 'no-preference']) {
    const page = await browser.newPage({viewport:{width:390,height:844}, reducedMotion});
    await page.goto(`${base}/tests/matchmaking-search-harness.html`);
    await expect(page.locator('.search-world')).toBeVisible();
    await page.evaluate(() => window.matchmakingSearchFixture.countdown());
    await expect(page.locator('.match-sequence-intro')).toBeVisible();
    if (reducedMotion === 'reduce') await expect(page.locator('.match-handoff')).toHaveCount(0);
    await page.evaluate(() => window.matchmakingSearchFixture.question());
    await expect(page.getByRole('heading', {name:'The first question is ready'})).toBeVisible();
    await expect(page.locator('.match-handoff')).toHaveCount(0, {timeout:1500});
    for (const avatar of await page.locator('.duel-scoreboard .duel-avatar').all()) await expect(avatar).toBeVisible();
    await page.close();
  }
});
