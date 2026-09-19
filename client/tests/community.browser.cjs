const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5201';
async function setup(t, path = '#/community', params = '') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/community-harness.html?' + params + path);
  await expect(page.locator('.community-page, #topic-detail')).toBeVisible();
  return page;
}
test('feed opens a post and one Back restores its reading position without growing the tab stack', async t => {
  const page = await setup(t);
  await expect(page.locator('.community-post')).toHaveCount(20);
  await page.getByRole('button', { name: 'Discover', exact: true }).first().click();
  await page.getByRole('button', { name: 'Following', exact: true }).first().click();
  const row = page.locator('.community-post').nth(4); await row.scrollIntoViewIfNeeded();
  const scroll = await page.locator('.community-page').evaluate(el => el.scrollTop);
  await row.locator('h2 button').click(); await expect(page.locator('.community-post--detail')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.community-post')).toHaveCount(20);
  await expect.poll(() => page.locator('.community-page').evaluate(el => el.scrollTop)).toBe(scroll);
});
test('composer keeps failed request IDs and account-scoped drafts through reload, publishes once', async t => {
  const page = await setup(t, '#/community/new');
  await page.getByLabel('Topic', { exact: true }).selectOption('33333333-3333-4333-8333-333333333333');
  await page.getByLabel('Title', { exact: true }).fill('A real question'); await page.getByLabel('Your thoughts', { exact: true }).fill('Why do some materials remember their shape?');
  await page.reload(); await expect(page.getByLabel('Title', { exact: true })).toHaveValue('A real question');
  await page.evaluate(() => { window.communityFixture.failNext = true; });
  await page.getByRole('button', { name: 'Publish post', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('Could not connect');
  await page.getByRole('button', { name: 'Publish post', exact: true }).click(); await expect(page.locator('.community-post--detail h1')).toHaveText('A real question');
  const calls = await page.evaluate(() => window.communityFixture.calls.filter(c => c.payload.operation === 'post_create'));
  assert.equal(calls.length, 2); assert.equal(calls[0].payload.requestId, calls[1].payload.requestId);
});
test('stale edits retain text, show canonical version and require explicit review', async t => {
  const page = await setup(t, '#/community/posts/post-0/edit');
  await page.getByLabel('Your thoughts', { exact: true }).fill('My valuable unsaved edit');
  await page.evaluate(() => { window.communityFixture.staleNext = true; });
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByLabel('Your thoughts', { exact: true })).toHaveValue('My valuable unsaved edit');
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
  await page.getByText('Review latest version', { exact: true }).click();
  await expect(page.getByText('A newer version from another device.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'I reviewed it · keep my draft' }).click(); await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('.community-post--detail .community-body')).toHaveText('My valuable unsaved edit');
});
test('reply anchors, comment writes and desired-state reactions work with canonical reloads', async t => {
  const page = await setup(t, '#/community/posts/post-0?comment=comment-2');
  await expect(page.locator('#community-comment-comment-2')).toBeVisible();
  const root = page.locator('#community-comment-comment-1');
  await root.locator(':scope > .community-actions').getByRole('button', { name: 'Reply', exact: true }).click();
  await root.getByLabel('Reply to Dilnoza').fill('Thank you for the experiment!'); await root.getByRole('button', { name: 'Post comment', exact: true }).click();
  await expect(page.getByText('Thank you for the experiment!', { exact: true })).toBeVisible();
  const helpful = page.locator('.community-post--detail').getByRole('button', { name: /Helpful/ });
  await helpful.click(); await expect(helpful).toHaveAttribute('aria-pressed', 'true'); await helpful.click(); await expect(helpful).toHaveAttribute('aria-pressed', 'false');
  const reactions = await page.evaluate(() => window.communityFixture.calls.filter(c => c.payload.operation === 'reaction').map(c => c.payload.reaction));
  assert.deepEqual(reactions, ['helpful', null]);
});
test('bookmarks survive view changes, reports use existing receipt, hidden posts can be restored', async t => {
  const page = await setup(t);
  await page.locator('.community-post').nth(1).getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: 'Saved', exact: true }).first().click(); await expect(page.locator('.community-post')).toHaveCount(1);
  const row = page.locator('.community-post'); await row.locator('summary').click(); await row.getByRole('button', { name: 'Report content', exact: true }).click();
  await page.getByRole('radio', { name: 'Spam' }).check(); await page.getByRole('button', { name: 'Send report' }).click(); await expect(page.locator('.report-receipt')).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click(); await row.getByRole('button', { name: 'Hide this post' }).click();
  await expect(page.locator('.community-post')).toHaveCount(1); await page.locator('button.community-settings-menu').click(); await page.getByRole('button', { name: 'Community settings', exact: true }).click();
  await page.locator('.community-visibility-group summary').filter({ hasText: 'Hidden posts' }).click();
  await page.getByRole('button', { name: 'Show again' }).click(); await expect(page.getByRole('button', { name: 'Show again' })).toHaveCount(0);
});
test('interest maximum is enforced, sharing is explicit and 320px Uzbek layouts have no overflow', async t => {
  const page = await setup(t, '#/community/interests');
  await expect(page.getByRole('checkbox', { name: /Show my interests/ })).not.toBeChecked();
  const options = page.locator('.community-interest-grid input'); for (let i = 0; i < 10; i++) await options.nth(i).check();
  await expect(options.nth(10)).toBeDisabled(); await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.communityFixture.preferences.followedTopicIds.length)).toBe(10);
  assert.equal(await page.evaluate(() => window.communityFixture.preferences.discoverable), false);
  await page.goto(base + '/tests/community-harness.html?lang=uz#/community'); await expect(page.locator('.community-post')).toHaveCount(20);
  for (const width of [320, 390, 768]) { await page.setViewportSize({ width, height: 800 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); }
  await page.setViewportSize({ width: 320, height: 800 }); await page.screenshot({ path: '/tmp/community-uz-320.png' });
});
test('disabled feature and blocks revoke visible content; account switch does not reuse composer text', async t => {
  const page = await setup(t, '#/community', 'disabled'); await expect(page.getByText('Community is not available right now. Please check back later.')).toBeVisible(); await expect(page.getByRole('button', { name: 'Write a post' })).toHaveCount(0);
  await page.goto(base + '/tests/community-harness.html#/community'); await expect(page.locator('.community-post')).toHaveCount(20); await page.evaluate(() => window.communityFixture.block()); await expect(page.locator('.community-post')).toHaveCount(0);
  await page.goto(base + '/tests/community-harness.html#/community/new'); await page.getByLabel('Title', { exact: true }).fill('Private draft from owner'); await page.evaluate(() => window.communityFixture.switchAccount()); await expect(page.getByLabel('Title', { exact: true })).toHaveValue('');
});

test('topic deep links retain the topic hero, replace section history and restore community position', async t => {
  const page = await setup(t, '#/topics/science/community');
  await expect(page.locator('.topic-hero h1')).toHaveText('Science');
  await expect(page.locator('.community-post')).toHaveCount(20);
  const length = await page.evaluate(() => history.length);
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(page.locator('.topic-record')).toBeVisible();
  await page.getByRole('button', { name: 'Community', exact: true }).click();
  assert.equal(await page.evaluate(() => history.length), length);
  const row = page.locator('.community-post').nth(3); await row.scrollIntoViewIfNeeded();
  const scroll = await page.locator('#topic-detail').evaluate(el => el.scrollTop);
  await row.locator('h2 button').click(); await expect(page.locator('.community-post--detail')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.topic-hero h1')).toHaveText('Science');
  await expect.poll(() => page.locator('#topic-detail').evaluate(el => el.scrollTop)).toBe(scroll);
});
test('editing from detail saves back to the original detail entry without an extra Back layer', async t => {
  const page = await setup(t);
  await page.locator('.community-post').first().locator('h2 button').click();
  await page.locator('.community-post--detail summary').click(); await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Your thoughts', { exact: true }).fill('An improved explanation.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('.community-post--detail .community-body')).toHaveText('An improved explanation.');
  await page.getByRole('button', { name: 'Back', exact: true }).click(); await expect(page.locator('.community-post')).toHaveCount(20);
});

test('delete response loss retries the committed receipt instead of deleting an unavailable target again', async t => {
  const page = await setup(t);
  await page.locator('.community-post').first().locator('h2 button').click();
  await page.locator('.community-post--detail summary').click();
  await page.locator('.community-menu').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.evaluate(() => { window.communityFixture.loseNextResponse = true; });
  await page.getByRole('alert').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not connect');
  await page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('.community-post--detail')).toHaveCount(0);
  const result = await page.evaluate(() => ({ calls: window.communityFixture.calls.filter(c => c.payload.operation === 'post_delete'), applied: window.communityFixture.applications.post_delete }));
  assert.equal(result.calls.length, 2); assert.equal(result.calls[0].payload.requestId, result.calls[1].payload.requestId); assert.equal(result.applied, 1);
});
test('preference response loss can replay the same receipt even after a canonical refresh reveals the newer revision', async t => {
  const page = await setup(t, '#/community/settings');
  await page.getByRole('checkbox', { name: 'Comments on my posts', exact: true }).uncheck();
  await page.evaluate(() => { window.communityFixture.loseNextResponse = true; });
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Could not connect');
  await page.evaluate(() => window.communityFixture.refresh());
  await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
  await page.getByRole('alert').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Your preferences are saved.', { exact: true })).toBeVisible();
  const result = await page.evaluate(() => ({ calls: window.communityFixture.calls.filter(c => c.payload.operation === 'preferences'), applied: window.communityFixture.applications.preferences }));
  assert.equal(result.calls.length, 2); assert.equal(result.calls[0].payload.requestId, result.calls[1].payload.requestId); assert.equal(result.applied, 1);
});
test('readonly and moderated own content never offers self-report or self-mute controls', async t => {
  const page = await setup(t, '#/community/posts/post-0?comment=comment-2');
  for (const status of ['rejected', 'removed']) {
    await page.evaluate(status => window.communityFixture.setOwnStatus(status), status);
    const post = page.locator('.community-post--detail');
    await expect(post.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    await post.locator('summary').click();
    await expect(post.getByRole('button', { name: 'Report content', exact: true })).toHaveCount(0);
    await expect(post.getByRole('button', { name: 'Mute this author', exact: true })).toHaveCount(0);
    const ownComment = page.locator('#community-comment-comment-2');
    await ownComment.locator('summary').click();
    await expect(ownComment.getByRole('button', { name: 'Report content', exact: true })).toHaveCount(0);
    await expect(ownComment.getByRole('button', { name: 'Mute this author', exact: true })).toHaveCount(0);
  }
  const other = page.locator('#community-comment-comment-1 > .community-actions .community-menu');
  await other.locator('summary').click();
  await expect(other.getByRole('button', { name: 'Report content', exact: true })).toBeVisible();
  await expect(other.getByRole('button', { name: 'Mute this author', exact: true })).toBeVisible();
});
test('narrow feed controls retain full labels and 44px touch targets with reduced motion', async t => {
  for (const lang of ['en', 'uz']) {
    const page = await setup(t, '#/community', 'lang=' + lang);
    await page.setViewportSize({ width: 320, height: 800 });
    await expect(page.locator('.community-post')).toHaveCount(20);
    const geometry = await page.locator('.community-feed-toolbar').evaluate(toolbar => {
      const filter = toolbar.querySelector('.community-language-filter');
      const label = filter.querySelector('span');
      return { fits: label.scrollWidth <= label.clientWidth + 1, heights: [...toolbar.querySelectorAll('button')].map(el => el.getBoundingClientRect().height),
        transition: getComputedStyle(toolbar.querySelector('.community-primary')).transitionDuration };
    });
    assert.ok(geometry.fits, 'The selected language label fits');
    assert.ok(geometry.heights.every(height => height >= 44));
    assert.equal(geometry.transition, '0s');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: '/tmp/community-refined-' + lang + '-320.png' });
  }
});

test('photo-only posts survive upload response loss, keep references in drafts and open an accessible gallery', async t => {
  const page = await setup(t, '#/community/new');
  await page.getByLabel('Topic', { exact: true }).selectOption('33333333-3333-4333-8333-333333333333');
  await expect(page.getByRole('button', { name: 'Publish post', exact: true })).toBeDisabled();
  const data = await page.evaluate(() => { window.communityFixture.loseUploadResponse = true; return window.communityFixture.demoPhoto.split(',')[1]; });
  await page.getByLabel('Add photos', { exact: true }).setInputFiles({ name: 'moon.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') });
  await expect(page.getByText('Upload failed. Retry or remove this photo.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish post', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.locator('.community-photo-edit')).toHaveCount(1);
  await page.getByLabel('Photo 1 description').fill('Moon over mountains');
  const uploads = await page.evaluate(() => window.communityFixture.calls.filter(call => call.name === 'community_media' && call.payload.operation === 'upload'));
  assert.equal(uploads.length, 2); assert.equal(uploads[0].payload.requestId, uploads[1].payload.requestId);
  assert.equal(uploads[0].payload.dataUrl, uploads[1].payload.dataUrl);
  assert.ok(Buffer.from(uploads[0].payload.dataUrl.split(',')[1], 'base64').length <= 196608);
  const drafts = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('quizup:community:draft:')));
  assert.equal(drafts.length, 1); assert.equal(drafts[0][1].includes('base64'), false); assert.equal(JSON.parse(drafts[0][1]).images[0].alt, 'Moon over mountains');
  await page.reload(); await expect(page.locator('.community-photo-edit')).toHaveCount(1);
  await expect(page.getByLabel('Photo 1 description')).toHaveValue('Moon over mountains');
  await page.getByRole('button', { name: 'Publish post', exact: true }).click();
  await expect(page.locator('.community-post--detail .community-gallery img')).toBeVisible();
  await expect(page.locator('.community-post--detail h1')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open photo', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Post photos' })).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open photo', exact: true })).toBeFocused();
});
test('photo feeds fit small screens, retry reads and navigate the lightbox with keys', async t => {
  const page = await setup(t, '#/community', 'photos');
  await expect(page.locator('.community-gallery img').first()).toBeVisible();
  for (const width of [320, 390, 1280]) { await page.setViewportSize({ width, height: 850 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); await page.screenshot({ path: `/tmp/community-photo-feed-${width}.png` }); }
  for (const [width, height, ratio] of [[1200,800,1.5],[1200,400,1.91],[400,1200,.8]]) {
    await page.evaluate(([width,height]) => window.communityFixture.setPhotoDimensions(width,height), [width,height]);
    await expect.poll(() => page.locator('.community-gallery').evaluate(gallery => [...gallery.querySelectorAll('.community-media-frame')].every(frame => Math.abs(frame.getBoundingClientRect().width / frame.getBoundingClientRect().height - Number(gallery.style.getPropertyValue('--community-media-ratio'))) < .01) && Number(gallery.style.getPropertyValue('--community-media-ratio')))).toBe(ratio);
  }
  await page.getByRole('button', { name: 'Open photo', exact: true }).first().click();
  await page.keyboard.press('ArrowRight'); await expect(page.getByRole('dialog').getByText('2 / 2', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowLeft'); await expect(page.getByRole('dialog').getByText('1 / 2', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.communityFixture.failImageRead = true; window.communityFixture.refresh(true); });
  await expect(page.getByText('Photo unavailable').first()).toBeVisible();
  await page.evaluate(() => { window.communityFixture.failImageRead = false; });
  await page.getByRole('button', { name: 'Retry', exact: true }).first().click();
  await expect(page.locator('.community-gallery img').first()).toBeVisible();
  await page.getByRole('button', { name: 'Open photo', exact: true }).first().click();
  await page.evaluate(() => window.communityFixture.removePhotos());
  await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.locator('.community-gallery img')).toHaveCount(0);
  await page.evaluate(() => window.communityFixture.block()); await expect(page.locator('.community-gallery img')).toHaveCount(0);
});
test('photo limit, unsupported input and account-scoped image drafts are enforced', async t => {
  const page = await setup(t, '#/community/new');
  await page.getByLabel('Add photos', { exact: true }).setInputFiles({ name: 'bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await expect(page.getByText('Choose a JPEG, PNG or WebP image.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove photo', exact: true }).click();
  const data = await page.evaluate(() => window.communityFixture.demoPhoto.split(',')[1]);
  const file = { name: 'moon.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') };
  await page.getByLabel('Add photos', { exact: true }).setInputFiles([file,file,file,file,file]);
  await expect(page.getByText('Choose up to 4 photos in total.')).toBeVisible();
  await expect(page.locator('.community-photo-edit')).toHaveCount(0);
  await page.getByLabel('Add photos', { exact: true }).setInputFiles([file,file,file,file]);
  await expect(page.locator('.community-photo-edit')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Add photos', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Remove photo 2', exact: true }).click(); await expect(page.locator('.community-photo-edit')).toHaveCount(3);
  await page.evaluate(() => window.communityFixture.switchAccount()); await expect(page.locator('.community-photo-edit')).toHaveCount(0);
});
