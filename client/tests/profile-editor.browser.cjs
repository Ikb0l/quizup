const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const { validateProfileJpeg } = require('../../server/build/main/profile-policy.js');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
const sample = path.resolve(__dirname, '../../server/tests/profile/fixtures/cover-720x1080.jpg');

async function open(t, { width = 390, height = 844, language = 'en', query = 'frame=solar_halo&cover=observatory', customCover = '' } = {}) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(`${base}/tests/progression-harness.html?profile&${query}&lang=${language}#/profile`);
  await page.locator('#my-profile-screen .profile-hero__name').waitFor();
  await page.evaluate(async customCover => {
    const resource = path => performance.getEntriesByType('resource').map(item => item.name).filter(url => new URL(url).pathname === path).at(-1) || path;
    const { default: nakama } = await import(resource('/src/shared/lib/nakama.ts'));
    const { useAuthStore } = await import(resource('/src/stores/authStore.ts'));
    const { useProfileStore } = await import(resource('/src/stores/profileStore.ts'));
    const { useProgressionStore } = await import(resource('/src/stores/progressionStore.ts'));
    const original = nakama.rpc.bind(nakama);
    const profile = { ...await original('get_profile_editor', {}), displayName: 'Ikboljon', avatarUrl: '/art/avatars/owl.svg', avatarMode: 'preset', telegramAvatarUrl: '/art/avatars/fox.svg', bio: 'Learning a little more every day.', countryCode: 'UZ', customCoverUrl: customCover };
    const fixture = window.editorTest = { profile, calls: [], reads: 0, failReads: false, failSave: false, holdSave: false, releaseSave: null,
      switchOwner() { const userId = '77777777-7777-4777-8777-777777777777'; useAuthStore.setState(state => ({ user: { ...state.user, userId, displayName: 'Another learner', photoUrl: '', bio: '', countryCode: null } })); useProgressionStore.getState().setOwner(userId); },
      motion(reducedMotion) { document.documentElement.classList.toggle('reduced-motion', reducedMotion); },
    };
    nakama.rpc = async (id, payload = {}) => {
      if (id === 'get_profile_editor') {
        fixture.reads++;
        if (fixture.failReads) throw Error('Offline');
        const userId = useAuthStore.getState().user.userId;
        return userId === profile.userId ? structuredClone(profile) : { ...profile, userId, displayName: 'Another learner', bio: '', avatarUrl: '', avatarMode: 'none', countryCode: null, customCoverUrl: '' };
      }
      if (id === 'get_detailed_profile') return { ...await original(id, payload), ...profile };
      if (id === 'update_profile') {
        fixture.calls.push(structuredClone(payload));
        if (fixture.holdSave) await new Promise(resolve => { fixture.releaseSave = resolve; });
        if (fixture.failSave) throw Error('Offline');
        if (payload.expectedRevision !== profile.revision) throw Error('PROFILE_STALE');
        for (const key of ['displayName', 'bio', 'countryCode']) profile[key] = payload[key];
        if (payload.avatar) {
          const avatar = payload.avatar; profile.avatarMode = avatar.kind === 'upload' ? 'custom' : avatar.kind;
          profile.avatarUrl = avatar.kind === 'upload' ? avatar.dataUrl : avatar.kind === 'preset' ? '/art/avatars/' + avatar.id + '.svg' : avatar.kind === 'telegram' ? profile.telegramAvatarUrl : '';
        }
        if (payload.cover) profile.customCoverUrl = payload.cover.kind === 'upload' ? payload.cover.dataUrl : '';
        profile.revision++;
        return structuredClone(profile);
      }
      return original(id, payload);
    };
    useAuthStore.setState(state => ({ user: { ...state.user, displayName: profile.displayName, photoUrl: profile.avatarUrl, bio: profile.bio, countryCode: profile.countryCode } }));
    await useProfileStore.getState().fetchProfile(profile.userId);
  }, customCover);
  await expect(page.locator('#my-profile-screen .profile-hero__name')).toHaveText('Ikboljon');
  await page.locator('#my-profile-screen .profile-hero__action').first().click();
  await expect(page.locator('#profile-game-name')).toHaveValue('Ikboljon');
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const save = page => page.locator('.profile-editor-save');
const photo = page => page.getByRole('button', { name: 'Change photo', exact: true });
const cover = page => page.getByRole('button', { name: 'Change cover', exact: true });
const preview = page => page.locator('.profile-editor-preview');
const writes = page => page.evaluate(() => window.editorTest.calls);
async function upload(page, slot) {
  await (slot === 'avatar' ? photo(page) : cover(page)).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('dialog').getByRole('button', { name: slot === 'avatar' ? /Upload photo/ : /Upload cover/ }).click();
  await (await chooser).setFiles(sample);
  await expect(page.getByRole('dialog').getByRole('heading', { name: slot === 'avatar' ? 'Crop your photo' : 'Crop your cover', exact: true })).toBeVisible();
  return page.getByRole('dialog');
}

test('the editor previews real equipped identity and saves personal fields without changing earned selections', async t => {
  const page = await open(t, { width: 1440, height: 1000 });
  const selections = await page.evaluate(() => structuredClone(window.progressionFixture.profile.selections));
  await expect(save(page)).toBeDisabled();
  await expect(preview(page).locator('.progression-portrait__frame img')).toHaveAttribute('src', /^\/assets\/frames-v2\/solar_halo-[a-f0-9]+\.svg$/);
  await expect(preview(page).locator('.profile-hero__cover img')).toHaveAttribute('src', '/assets/progression/cover-observatory-1536.webp');
  await page.getByLabel('Game name', { exact: true }).fill('Curious Ikboljon');
  await page.getByLabel('About you', { exact: false }).fill('Learning through play.');
  await page.locator('#profile-country').selectOption('GB');
  await expect(preview(page)).toContainText('Curious Ikboljon');
  await expect(preview(page)).toContainText('Learning through play.');
  await expect(preview(page)).toContainText('United Kingdom');
  await expect(page.locator('.profile-editor-header')).toContainText('Unsaved changes');
  assert.equal((await writes(page)).length, 0);
  await save(page).click();
  await expect(page.locator('#my-profile-screen .profile-hero__name')).toHaveText('Curious Ikboljon');
  const [request] = await writes(page);
  assert.equal(request.bio, 'Learning through play.'); assert.equal(request.countryCode, 'GB');
  assert.equal(request.expectedRevision, 1); assert.match(request.requestId, /^[0-9a-f]{32}$/);
  assert.equal(request.selections, undefined);
  assert.deepEqual(await page.evaluate(() => window.progressionFixture.profile.selections), selections);
});

test('photo choices preview immediately, restore keyboard focus, and choosing the saved preset clears the draft', async t => {
  const page = await open(t);
  await photo(page).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Owl', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape'); await expect(photo(page)).toBeFocused();
  await photo(page).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fox', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(preview(page).locator('.social-portrait img')).toHaveAttribute('src', '/art/avatars/fox.svg');
  await expect(save(page)).toBeEnabled();
  await photo(page).click(); await page.getByRole('dialog').getByRole('button', { name: 'Owl', exact: true }).click();
  await expect(save(page)).toBeDisabled();
  await photo(page).click(); await page.getByRole('button', { name: 'Use my Telegram photo', exact: true }).click();
  await save(page).click();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
  assert.deepEqual((await writes(page))[0].avatar, { kind: 'telegram' });
});

test('avatar upload uses the real crop encoder, supports cancel, and stays a draft until Save', async t => {
  const page = await open(t);
  let dialog = await upload(page, 'avatar');
  await dialog.getByRole('slider', { name: 'Zoom', exact: true }).fill('1.5');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(save(page)).toBeDisabled();
  await expect(photo(page)).toBeFocused();
  dialog = await upload(page, 'avatar');
  await dialog.getByRole('button', { name: 'Use image', exact: true }).click();
  await expect(preview(page).locator('.social-portrait img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  assert.equal((await writes(page)).length, 0);
  await save(page).click();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
  const image = validateProfileJpeg((await writes(page))[0].avatar.dataUrl, 'avatar');
  assert.equal(image.width, 256); assert.equal(image.height, 256); assert.ok(image.bytes <= 32768);
});

test('an equipped cover remains the visible source when a custom photo is uploaded and saved', async t => {
  const page = await open(t);
  const before = await preview(page).locator('.profile-hero__cover img').getAttribute('src');
  const dialog = await upload(page, 'cover');
  await expect(dialog).toContainText('Your equipped reward cover will remain on your profile.');
  await dialog.getByRole('button', { name: 'Use image', exact: true }).click();
  await expect(preview(page).locator('.profile-hero__cover img')).toHaveAttribute('src', before);
  await cover(page).click();
  await expect(page.getByRole('dialog')).toContainText('Unsaved changes');
  await expect(page.getByRole('dialog').locator('.profile-cover-picker__upload img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Full preview', exact: true }).click();
  await expect(page.getByRole('dialog').locator('.profile-hero__cover img')).toHaveAttribute('src', before);
  await page.keyboard.press('Escape');
  await save(page).click();
  await expect(page.locator('#my-profile-screen')).toBeVisible();
  const image = validateProfileJpeg((await writes(page))[0].cover.dataUrl, 'cover');
  assert.equal(image.width / image.height, 2 / 3); assert.ok(image.bytes <= 98304);
  assert.equal(await page.evaluate(() => window.progressionFixture.profile.selections.coverId), 'observatory');
  await page.locator('#my-profile-screen .profile-hero__action').first().click();
  await cover(page).click();
  await expect(page.getByRole('dialog')).toContainText('Saved underneath your reward cover');
});

test('custom cover removal previews the default and only persists after Save', async t => {
  const page = await open(t, { query: '', customCover: '/assets/progression/cover-scholars_desk-768.webp' });
  await expect(preview(page)).toContainText('Your uploaded cover');
  await cover(page).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Default cover');
  await page.keyboard.press('Escape');
  await expect(preview(page).locator('.profile-hero__cover img')).toHaveAttribute('src', '/art/library-cover.webp');
  assert.equal((await writes(page)).length, 0);
  await save(page).click(); await expect(page.locator('#my-profile-screen')).toBeVisible();
  assert.deepEqual((await writes(page))[0].cover, { kind: 'none' });
});

test('drafts survive earned-style navigation and offline retry reuses the same save request', async t => {
  const page = await open(t);
  await page.locator('#profile-game-name').fill('Unsaved learner');
  await photo(page).click(); await page.getByRole('dialog').getByRole('button', { name: 'Fox', exact: true }).click();
  await page.locator('.profile-editor-style').click();
  await expect(page.locator('.progression-reward-tabs')).toBeVisible();
  await page.locator('.progression-page .discovery-header').getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('#profile-game-name')).toHaveValue('Unsaved learner');
  await expect(preview(page).locator('.social-portrait img')).toHaveAttribute('src', '/art/avatars/fox.svg');
  await page.evaluate(() => { window.editorTest.failSave = true; });
  await save(page).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Your draft is still here');
  await page.evaluate(() => { window.editorTest.failSave = false; });
  await save(page).click();
  await expect(page.locator('#my-profile-screen .profile-hero__name')).toHaveText('Unsaved learner');
  const calls = await writes(page); assert.equal(calls.length, 2); assert.equal(calls[0].requestId, calls[1].requestId);
});

test('field errors focus the affected input and a stale save preserves the draft for explicit retry', async t => {
  const page = await open(t);
  await page.locator('#profile-game-name').fill('A'); await save(page).click();
  await expect(page.locator('#profile-game-name')).toBeFocused(); await expect(page.locator('#profile-game-name')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert')).toContainText('2 and 50'); assert.equal((await writes(page)).length, 0);
  await page.locator('#profile-game-name').fill('Changed name');
  await page.locator('#profile-bio').fill('one\ntwo\nthree\nfour'); await save(page).click();
  await expect(page.locator('#profile-bio')).toBeFocused(); assert.equal((await writes(page)).length, 0);
  await page.locator('#profile-bio').fill('A new biography.');
  await page.evaluate(() => { window.editorTest.profile.revision++; });
  await save(page).click();
  await expect(page.getByRole('alert')).toContainText('changed elsewhere');
  await expect(page.locator('#profile-game-name')).toHaveValue('Changed name');
  await save(page).click(); await expect(page.locator('#my-profile-screen')).toBeVisible();
  const calls = await writes(page); assert.equal(calls[0].expectedRevision, 1); assert.equal(calls[1].expectedRevision, 2); assert.notEqual(calls[0].requestId, calls[1].requestId);
});

test('account changes hide private drafts and a late save cannot overwrite the next account', async t => {
  const page = await open(t);
  await page.locator('#profile-game-name').fill('Private draft');
  await page.evaluate(() => { window.editorTest.holdSave = true; });
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await page.evaluate(() => window.editorTest.switchOwner());
  await expect(page.locator('#profile-game-name')).toHaveValue('Another learner');
  await expect(page.locator('#profile-editor-screen')).not.toContainText('Private draft');
  await page.evaluate(() => window.editorTest.releaseSave());
  await expect(page.locator('#profile-game-name')).toHaveValue('Another learner');
  await expect(page.locator('#profile-editor-screen')).not.toContainText('Private draft');
  await expect(save(page)).toBeDisabled();
  await page.locator('#profile-game-name').fill('Another learner edited');
  await expect(save(page)).toBeEnabled();
});

test('small Uzbek layouts retain reachable controls, focus trapping and the app typography', async t => {
  const page = await open(t, { width: 320, height: 568, language: 'uz' });
  await page.locator('#profile-game-name').fill('Oʻtkir Karimov Abdulaziz Muhammadali Shamsiddin');
  for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 960 }]) {
    await page.setViewportSize(viewport);
    await page.locator('#profile-country').scrollIntoViewIfNeeded();
    const geometry = await page.evaluate(() => {
      const main = document.querySelector('#profile-editor-screen'), button = document.querySelector('.profile-editor-save'), bounds = button.getBoundingClientRect();
      return { overflow: main.scrollWidth > main.clientWidth || document.documentElement.scrollWidth > innerWidth, family: getComputedStyle(main).fontFamily, button: { y: bounds.y, height: bounds.height, bottom: bounds.bottom } };
    });
    assert.equal(geometry.overflow, false); assert.match(geometry.family, /Montserrat/);
    assert.ok(geometry.button.y >= 0 && geometry.button.bottom <= viewport.height && geometry.button.height >= 44);
    assert.equal(await page.locator('input#profile-game-name').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16), true);
  }
  await page.setViewportSize({ width: 320, height: 568 });
  await preview(page).getByRole('button').filter({ has: page.locator('svg') }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); assert.equal(await page.getByRole('dialog').evaluate(el => el.contains(document.activeElement)), true); }
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#profile-editor-screen').evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.playState === 'running').length), 0);
});

test('an invalid photo stays in the picker with a readable error and never changes the saved avatar', async t => {
  const page = await open(t);
  await photo(page).click(); const chooser = page.waitForEvent('filechooser');
  await page.getByRole('dialog').getByRole('button', { name: /Upload photo/ }).click();
  await (await chooser).setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('valid JPG, PNG or WebP');
  await page.keyboard.press('Escape');
  await expect(preview(page).locator('.social-portrait img')).toHaveAttribute('src', '/art/avatars/owl.svg');
  assert.equal((await writes(page)).length, 0);
  await expect(save(page)).toBeDisabled();
});

test('discard restores all personal fields and a removed photo without saving', async t => {
  const page = await open(t);
  await page.locator('#profile-game-name').fill('Temporary name');
  await page.locator('#profile-bio').fill('Temporary biography.');
  await page.locator('#profile-country').selectOption('');
  await photo(page).click(); await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(preview(page).locator('.social-portrait img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(page.locator('#profile-game-name')).toHaveValue('Ikboljon');
  await expect(page.locator('#profile-bio')).toHaveValue('Learning a little more every day.');
  await expect(page.locator('#profile-country')).toHaveValue('UZ');
  await expect(preview(page).locator('.social-portrait img')).toHaveAttribute('src', '/art/avatars/owl.svg');
  await expect(save(page)).toBeDisabled(); assert.equal((await writes(page)).length, 0);
});

test('an editor read failure offers recovery without replacing the saved profile with empty fields', async t => {
  const page = await open(t);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await page.evaluate(() => { window.editorTest.failReads = true; });
  await page.locator('#my-profile-screen .profile-hero__action').first().click();
  await expect(page.getByRole('alert')).toContainText('could not be loaded');
  await expect(page.locator('#profile-game-name')).toHaveCount(0); await expect(save(page)).toBeDisabled();
  await page.evaluate(() => { window.editorTest.failReads = false; });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('#profile-game-name')).toHaveValue('Ikboljon');
  await expect(save(page)).toBeDisabled();
});

test('personal editing works with progression disabled and does not display inactive equipment', async t => {
  const page = await open(t, { query: 'disabled&frame=solar_halo&cover=observatory' });
  await expect(page.locator('.profile-editor-earned')).toHaveCount(0);
  await expect(preview(page).locator('.progression-portrait__frame img')).toHaveCount(0);
  await expect(preview(page).locator('.profile-hero__cover img')).toHaveAttribute('src', '/art/library-cover.webp');
  await page.locator('#profile-game-name').fill('My personal name'); await save(page).click();
  await expect(page.locator('#my-profile-screen .profile-hero__name')).toHaveText('My personal name');
  assert.equal((await writes(page)).length, 1);
});
