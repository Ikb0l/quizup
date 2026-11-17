const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const { validateProfileJpeg } = require('../../server/build/main/profile-policy.js');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5341';
const jpeg = dimensions => path.resolve(__dirname, '../../server/tests/profile/fixtures/cover-' + dimensions + '.jpg');

async function fixture(t, width = 390, legacy = false, lang = 'en') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/progression-harness.html?profile&full-showcase&lang=' + lang + '#/profile');
  await expect(page.locator('.profile-ribbon')).toBeVisible();
  await page.evaluate(async legacyImage => {
    const resource = path => performance.getEntriesByType('resource').map(item => item.name).filter(url => new URL(url).pathname === path).at(-1) || path;
    const { default: nakama } = await import(resource('/src/shared/lib/nakama.ts')); 
    const { useProfileStore } = await import(resource('/src/stores/profileStore.ts'));
    const original = nakama.rpc.bind(nakama);
    const owner = window.progressionFixture.profile;
    const originalEditor = await original('get_profile_editor', {});
    const editor = { ...originalEditor, displayName: 'Oʻtkir Karimov Abdulaziz Muhammadali Shamsiddin', bio: 'Learning history, languages and science. '.repeat(4).slice(0, 160), countryCode: 'UZ' };
    let storedImage = legacyImage;
    let ref = 'profile-media:' + editor.userId + ':cover:99999999-9999-4999-8999-999999999999';
    if (storedImage) editor.customCoverUrl = ref;
    let mediaDelay = 0;
    const calls = []; window.coverTest = { calls, editor, owner, store: { useProfileStore }, set mediaDelay(value) { mediaDelay = value; }, get mediaDelay() { return mediaDelay; } };
    nakama.rpc = async (id, payload = {}) => {
      if (id === 'get_profile_editor') return structuredClone(editor);
      if (id === 'get_detailed_profile') return { ...await original(id, payload), displayName: editor.displayName, bio: editor.bio, countryCode: editor.countryCode, customCoverUrl: editor.customCoverUrl };
      if (id === 'get_profile_media' && payload.ref?.includes(':cover:') && storedImage) {
        if (mediaDelay) await new Promise(resolve => setTimeout(resolve, mediaDelay));
        const image = new Image(); image.src = storedImage; await image.decode();
        return { ref: payload.ref, dataUrl: storedImage, width: image.naturalWidth, height: image.naturalHeight };
      }
      if (id === 'update_profile') {
        calls.push(structuredClone(payload));
        if (payload.expectedRevision !== editor.revision) throw Error('PROFILE_STALE');
        if (payload.cover?.kind === 'upload') {
          ref = 'profile-media:' + editor.userId + ':cover:99999999-9999-4999-8999-' + String(editor.revision + 1).padStart(12, '0');
          storedImage = payload.cover.dataUrl; editor.customCoverUrl = ref;
        }
        if (payload.cover?.kind === 'none') { storedImage = ''; editor.customCoverUrl = ''; }
        for (const key of ['displayName', 'bio', 'countryCode']) if (key in payload) editor[key] = payload[key];
        editor.revision++;
        return structuredClone(editor);
      }
      return original(id, payload);
    };
    await useProfileStore.getState().fetchProfile(editor.userId);
  }, legacy ? 'data:image/jpeg;base64,' + fs.readFileSync(jpeg('960x320')).toString('base64') : '');
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const sceneMetrics = locator => locator.evaluate(scene => ({ width: scene.offsetWidth, height: scene.offsetHeight, nameHeight: scene.querySelector('.profile-hero__name').offsetHeight, nameSize: getComputedStyle(scene.querySelector('.profile-hero__name')).fontSize, avatar: scene.querySelector('.profile-hero__portrait').offsetWidth, background: getComputedStyle(scene, '::before').backgroundImage }));
async function openEditor(page) {
  await page.locator('#my-profile-screen .profile-hero__action').first().click();
  await expect(page.locator('#profile-editor-screen')).toBeVisible();
  await expect(page.locator('#profile-game-name')).toBeEnabled();
}
async function crop(page) {
  await page.locator('.profile-editor-cover input[type=file]').nth(1).setInputFiles(jpeg('720x1080'));
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.profile-cover-preview__surface')).toBeVisible();
  await expect.poll(() => dialog.locator('.profile-cover-preview__frame').evaluate(e => e.clientHeight)).toBeGreaterThan(50);
  return dialog;
}

test('cover upload preview matches the saved phone and desktop profile, without saving from its controls', async t => {
  const page = await fixture(t);
  await openEditor(page);
  const dialog = await crop(page);
  const phone = await sceneMetrics(dialog.locator('.profile-hero__scene'));
  assert.equal(phone.width, 390);
  assert.equal(phone.nameSize, '29px');
  await dialog.getByRole('button', { name: 'Desktop', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Desktop', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const desktop = await sceneMetrics(dialog.locator('.profile-hero__scene'));
  assert.equal(desktop.width, 900);
  assert.equal(desktop.avatar, 140);
  assert.equal(desktop.nameSize, '36px');
  assert.equal(await page.evaluate(() => window.coverTest.calls.length), 0);
  assert.equal(await dialog.locator('.profile-cover-preview__surface').evaluate(el => el.hasAttribute('inert')), true);
  await dialog.getByRole('button', { name: 'Use image', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
  const saved = await page.evaluate(() => window.coverTest.calls[0]);
  const validated = validateProfileJpeg(saved.cover.dataUrl, 'cover');
  assert.equal(validated.width, 720); assert.equal(validated.height, 1080); assert.ok(validated.bytes <= 98304);
  await page.locator('#my-profile-screen .profile-hero__cover img').evaluate(img => img.decode());
  assert.deepEqual(await sceneMetrics(page.locator('#my-profile-screen .profile-hero__scene')), phone);
  await page.setViewportSize({ width: 1280, height: 1000 });
  assert.deepEqual(await sceneMetrics(page.locator('#my-profile-screen .profile-hero__scene')), desktop);
});

test('a known custom cover stays neutral while loading and never substitutes the default image', async t => {
  const page = await fixture(t, 390, true);
  const hero = page.locator('#my-profile-screen .profile-hero');
  const cover = hero.locator('.profile-hero__cover img');
  await expect(cover).toHaveAttribute('src', /^blob:/);
  await page.evaluate(() => {
    const { useProfileStore } = window.coverTest.store;
    window.coverTest.mediaDelay = 700;
    useProfileStore.setState(state => ({ profile: { ...state.profile, customCoverUrl: 'profile-media:' + window.coverTest.editor.userId + ':cover:88888888-8888-4888-8888-888888888888' } }));
  });
  await expect(hero).toHaveAttribute('data-cover-state', 'loading');
  assert.equal(await cover.count(), 0, 'the library fallback must not stand in for a known custom cover');
  await expect(hero).toHaveAttribute('data-cover-state', 'ready');
  await expect(cover).toHaveAttribute('src', /^blob:/);
  assert.equal(await hero.locator('img[src*="library-cover"]').count(), 0);
});

test('cover framing sliders update the preview and export the same composition; cancel preserves the saved cover', async t => {
  const page = await fixture(t, 320, true);
  const before = await page.locator('.profile-hero__cover img').getAttribute('src');
  await openEditor(page);
  const dialog = await crop(page);
  const preview = dialog.locator('.profile-hero__cover img');
  const first = await preview.getAttribute('src');
  await dialog.getByRole('slider', { name: 'Zoom', exact: true }).fill('2');
  await dialog.locator('.profile-cover-preview__frame').scrollIntoViewIfNeeded();
  const bounds = await dialog.locator('.profile-cover-preview__frame').boundingBox();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 28, bounds.y + bounds.height / 2 - 20, { steps: 4 });
  await page.mouse.up();
  assert.ok(Number(await dialog.getByRole('slider', { name: 'Left / right', exact: true }).inputValue()) > 0, 'dragging the preview must reposition the crop');
  await dialog.getByRole('slider', { name: 'Left / right', exact: true }).fill('0.5');
  await dialog.getByRole('slider', { name: 'Up / down', exact: true }).fill('-0.4');
  await expect(preview).not.toHaveAttribute('src', first);
  const framing = await preview.getAttribute('src');
  await dialog.getByRole('button', { name: 'Use image', exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
  const difference = await page.evaluate(async framing => {
    const saved = window.coverTest.calls[0].cover.dataUrl;
    async function pixels(src) { const img = new Image(); img.src = src; await img.decode(); const c = document.createElement('canvas'); c.width = 36; c.height = 54; c.getContext('2d').drawImage(img, 0, 0, 36, 54); return c.getContext('2d').getImageData(0, 0, 36, 54).data; }
    const [a, b] = await Promise.all([pixels(framing), pixels(saved)]);
    return a.reduce((sum, channel, i) => sum + Math.abs(channel - b[i]), 0) / a.length;
  }, framing);
  assert.ok(difference < 3, 'preview and export changed composition: ' + difference);
  await expect(page.locator('.profile-hero__cover img')).not.toHaveAttribute('src', before);
  await openEditor(page);
  const second = await crop(page);
  await second.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  assert.equal(await page.evaluate(() => window.coverTest.calls.length), 1);
});

test('legacy cover previews and narrow Uzbek crop controls stay usable without horizontal overflow', async t => {
  const page = await fixture(t, 320, true, 'uz');
  await openEditor(page);
  const existing = page.locator('.profile-editor-cover .profile-hero__cover img');
  await existing.evaluate(img => img.decode());
  assert.equal(await existing.evaluate(img => img.naturalWidth / img.naturalHeight), 3);
  const dialog = await crop(page);
  for (const device of ['Telefon', 'Kompyuter']) {
    await dialog.getByRole('button', { name: device, exact: true }).click();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
  }
  for (const slider of await dialog.getByRole('slider').all()) { await slider.scrollIntoViewIfNeeded(); await slider.focus(); await expect(slider).toBeFocused(); }
  await dialog.locator('.duel-dialog__header button').focus();
  for (let index = 0; index < 12; index++) {
    await page.keyboard.press('Tab');
    assert.equal(await dialog.evaluate(el => el.contains(document.activeElement) && !document.activeElement.closest('[inert]')), true, 'focus must skip the read-only profile preview');
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(await page.evaluate(() => window.coverTest.calls.length), 0);
});

test('white covers keep identity text readable with long content at phone and desktop widths', async t => {
  const page = await fixture(t, 320);
  await page.evaluate(async () => {
    const { useProfileStore } = await import('/src/stores/profileStore.ts');
    const c = document.createElement('canvas'); c.width = 720; c.height = 1080; const ctx = c.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 720, 1080);
    useProfileStore.setState(s => ({ profile: { ...s.profile, customCoverUrl: c.toDataURL('image/jpeg') } }));
  });
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    const contrast = await page.evaluate(() => {
      const scene = document.querySelector('.profile-hero__scene');
      const rect = scene.getBoundingClientRect();
      const overlay = getComputedStyle(scene, '::before').backgroundImage;
      const stops = [...overlay.matchAll(/(rgba?\([^)]+\))\s+([\d.]+)(px|%)/g)];
      if (stops.length < 2) throw Error('Cannot sample the profile overlay: ' + overlay);
      const c = document.createElement('canvas'); c.width = 1; c.height = Math.ceil(rect.height);
      const ctx = c.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 1, c.height);
      const gradient = ctx.createLinearGradient(0, 0, 0, rect.height);
      for (const [, color, amount, unit] of stops) gradient.addColorStop(unit === '%' ? Number(amount) / 100 : Number(amount) / rect.height, color);
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, 1, c.height);
      const lum = rgb => rgb.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
      return [...scene.querySelectorAll('.profile-hero__name,.progression-title,.profile-level__label,.profile-hero__metadata,.profile-hero__bio,.profile-hero__rank')].map(el => {
        const style = getComputedStyle(el), y = Math.floor(el.getBoundingClientRect().top - rect.top + parseFloat(style.fontSize) / 2);
        const bg = [...ctx.getImageData(0, y, 1, 1).data], fg = style.color.match(/[\d.]+/g).slice(0, 3).map(Number);
        return { text: el.textContent, ratio: (lum(fg) + .05) / (lum(bg) + .05), threshold: parseFloat(style.fontSize) >= 24 ? 3 : 4.5 };
      });
    });
    assert.ok(contrast.every(item => item.ratio >= item.threshold), width + ': ' + JSON.stringify(contrast));
  }
});

test('detailed photos fit the cover byte budget without changing aspect ratio or avatar encoding', async t => {
  const page = await fixture(t);
  const images = await page.evaluate(async () => {
    const { exportProfileCrop } = await import('/src/components/profile/imageProcessing.ts');
    const canvas = document.createElement('canvas'); canvas.width = 720; canvas.height = 1080;
    const context = canvas.getContext('2d'), pixels = context.createImageData(720, 1080); let seed = 42;
    for (let i = 0; i < pixels.data.length; i++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; pixels.data[i] = i % 4 === 3 ? 255 : seed >>> 24; }
    context.putImageData(pixels, 0, 0);
    const image = { source: canvas, width: 720, height: 1080, close() {} };
    return { cover: exportProfileCrop(image, 'cover', 1, 0, 0), avatar: exportProfileCrop(image, 'avatar', 1, 0, 0) };
  });
  const cover = validateProfileJpeg(images.cover, 'cover'), avatar = validateProfileJpeg(images.avatar, 'avatar');
  assert.equal(cover.width / cover.height, 2 / 3); assert.ok(cover.bytes <= 98304);
  assert.ok(cover.width < 720, 'high detail should exercise the smaller-image fallback');
  assert.equal(avatar.width, 256); assert.equal(avatar.height, 256); assert.ok(avatar.bytes <= 32768);
});
