const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5201';
async function setup(t, path = '#/community', params = '') {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []));
  if (params.includes('clock')) await page.clock.install();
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
  await page.getByRole('button', { name: 'Publish post', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('Couldn’t confirm the request.');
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
  const row = page.locator('.community-post'); await row.getByRole('button', { name: 'Post options' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Report content', exact: true }).click();
  await page.getByRole('radio', { name: 'Spam' }).check(); await page.getByRole('button', { name: 'Send report' }).click(); await expect(page.locator('.report-receipt')).toBeVisible();
  await page.getByRole('button', { name: 'Done', exact: true }).click(); await row.getByRole('button', { name: 'Post options' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Hide this post' }).click();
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
  await page.locator('.community-post--detail').getByRole('button', { name: 'Post options' }).click(); await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Your thoughts', { exact: true }).fill('An improved explanation.');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('.community-post--detail .community-body')).toHaveText('An improved explanation.');
  await page.getByRole('button', { name: 'Back', exact: true }).click(); await expect(page.locator('.community-post')).toHaveCount(20);
});

test('delete response loss retries the committed receipt instead of deleting an unavailable target again', async t => {
  const page = await setup(t);
  await page.locator('.community-post').first().locator('h2 button').click();
  await page.locator('.community-post--detail').getByRole('button', { name: 'Post options' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.evaluate(() => { window.communityFixture.loseNextResponse = true; });
  await page.getByRole('dialog', { name: 'Delete post?' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Couldn’t confirm the request.');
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
  await expect(page.getByRole('alert')).toContainText('Couldn’t confirm the request.');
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
    await post.getByRole('button', { name: 'Post options' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Report content', exact: true })).toHaveCount(0);
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Mute this author', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    const ownComment = page.locator('#community-comment-comment-2');
    await ownComment.getByRole('button', { name: 'Comment options' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Report content', exact: true })).toHaveCount(0);
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Mute this author', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
  }
  await page.locator('#community-comment-comment-1 > .community-comment-header').getByRole('button', { name: 'Comment options' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Report content', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Mute this author', exact: true })).toBeVisible();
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
  await expect(page.locator('button.community-add-photos')).toBeDisabled();
  await page.getByRole('button', { name: 'Remove photo 2', exact: true }).click(); await expect(page.locator('.community-photo-edit')).toHaveCount(3);
  await page.evaluate(() => window.communityFixture.switchAccount()); await expect(page.locator('.community-photo-edit')).toHaveCount(0);
});

test('reactions respond before a slow reply, roll back on failure and never detach content or move focus', async t => {
  const page = await setup(t, '#/activity', 'photos');
  const row = page.locator('.community-post').first(), like = row.getByRole('button', { name: 'Like', exact: true });
  await expect(row.locator('.community-gallery img').first()).toBeVisible();
  await like.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    window.communityFixture.writeDelayMs = 1200; window.communityFixture.failNext = true;
    window.communityFixture.beforeReads = window.communityFixture.calls.filter(c => c.name === 'community_read').length;
    const row = document.querySelector('.community-post');
    window.communityFixture.originalRow = row;
    window.communityFixture.originalImage = row.querySelector('img');
    window.communityFixture.originalScroll = document.querySelector('.community-page').scrollTop;
  });
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
  await expect(like).toContainText('4');
  await expect(like).toBeFocused();
  await expect(row.getByRole('alert')).toContainText('Couldn’t confirm the request.');
  await expect(like).toHaveAttribute('aria-pressed', 'false'); await expect(like).toContainText('3');
  await expect(like).toBeFocused();
  assert.deepEqual(await page.evaluate(() => {
    const f = window.communityFixture;
    return { reads: f.calls.filter(c => c.name === 'community_read').length === f.beforeReads, row: f.originalRow.isConnected, image: f.originalImage.isConnected, scroll: Math.abs(document.querySelector('.community-page').scrollTop - f.originalScroll) < 1 };
  }), { reads: true, row: true, image: true, scroll: true });
  await row.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(like).toBeEnabled(); await expect(like).toHaveAttribute('aria-pressed', 'true');
  const receipts = await page.evaluate(() => window.communityFixture.calls.filter(c => c.payload.operation === 'reaction').map(c => c.payload.requestId));
  assert.equal(receipts.length, 2); assert.equal(receipts[0], receipts[1]);
});
test('post deletion stays in the mobile viewport and cancel restores focus without touching the post', async t => {
  const page = await setup(t, '#/activity', 'photos');
  await page.setViewportSize({ width: 320, height: 568 });
  const row = page.locator('.community-post').first(), trigger = row.getByRole('button', { name: 'Post options' });
  await trigger.click(); await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete post?' }), cancel = dialog.getByRole('button', { name: 'Cancel', exact: true });
  await expect(cancel).toBeFocused();
  for (const name of ['Delete', 'Cancel']) {
    const box = await dialog.getByRole('button', { name, exact: true }).boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 568 && box.height >= 44);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: '/tmp/community-delete-confirm-320.png' });
  await cancel.click(); await expect(trigger).toBeFocused(); await expect(page.locator('.community-post')).toHaveCount(20);
  assert.equal(await page.evaluate(() => window.communityFixture.calls.filter(c => c.payload.operation === 'post_delete').length), 0);
});
test('pending delete cannot dismiss its dialog; stale content must be reviewed before confirming again', async t => {
  const page = await setup(t, '#/activity/posts/post-0');
  await page.getByRole('button', { name: 'Post options' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.evaluate(() => { window.communityFixture.writeDelayMs = 700; window.communityFixture.staleNext = true; });
  const dialog = page.getByRole('dialog', { name: 'Delete post?' });
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click(); await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Review updated content' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Review updated content' }).click();
  await expect(page.locator('.community-body').first()).toHaveText('A newer version from another device.');
  await page.getByRole('button', { name: 'Post options' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete post?' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.locator('.community-post--detail')).toHaveCount(0);
  const requests = await page.evaluate(() => window.communityFixture.calls.filter(c => c.payload.operation === 'post_delete').map(c => c.payload));
  assert.deepEqual(requests.map(r => r.expectedRevision), [1, 2]); assert.notEqual(requests[0].requestId, requests[1].requestId);
});
test('periodic photo renewal keeps the decoded photo visible until the new bytes arrive', async t => {
  const page = await setup(t, '#/activity', 'photos&clock');
  const photo = page.locator('.community-gallery img').first();
  await expect(photo).toBeVisible();
  await page.evaluate(() => { window.communityFixture.imageDelayMs = 800; window.communityFixture.photo = document.querySelector('.community-gallery img'); window.communityFixture.src = window.communityFixture.photo.src; window.communityFixture.imageReads = window.communityFixture.calls.filter(c => c.name === 'community_media').length; });
  await page.clock.fastForward(61000);
  await expect.poll(() => page.evaluate(() => window.communityFixture.calls.filter(c => c.name === 'community_media').length)).toBeGreaterThan(await page.evaluate(() => window.communityFixture.imageReads));
  await expect(photo).toBeVisible();
  assert.equal(await page.evaluate(() => window.communityFixture.photo.isConnected && document.querySelector('.community-gallery img').src === window.communityFixture.src), true);
  await page.clock.runFor(1000);
  await expect(photo).toBeVisible();
});

test('deleting one photo post keeps unrelated decoded photos in place', async t => {
  const page = await setup(t, '#/activity', 'photos&photos-many');
  const other = page.locator('.community-post').nth(1).locator('.community-gallery img');
  await page.locator('.community-post').nth(1).locator('.community-gallery').scrollIntoViewIfNeeded(); await expect(other).toBeVisible();
  const src = await other.getAttribute('src');
  await page.locator('.community-post').first().getByRole('button', { name: 'Post options' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete post?' }).getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.community-post').first().locator('.community-gallery img')).toHaveAttribute('src', src);
  assert.equal(await page.evaluate(() => window.communityFixture.calls.filter(c => c.name === 'community_media' && c.payload.imageId === 'photo-other').length), 1);
});

test('compact comment composer grows for multiline text, caps long drafts and resets after sending', async t => {
  const page = await setup(t, '#/community/posts/post-0');
  const form = page.locator('.community-comments > .community-comment-form');
  const input = form.getByRole('textbox');
  await expect(input).toBeVisible();
  const initial = (await input.boundingBox()).height;
  assert.ok(initial >= 44 && initial <= 50, 'empty composer is one comfortable input line');
  const counter = await form.locator('.community-comment-footer > small').boundingBox();
  const send = await form.getByRole('button', { name: 'Post comment', exact: true }).boundingBox();
  assert.ok(counter.y >= send.y && counter.y + counter.height <= send.y + send.height, 'counter shares the action row');
  await input.fill('First line'); await input.press('Enter'); await input.pressSequentially('Second line');
  await expect(input).toHaveValue('First line\nSecond line'); await expect(input).toBeFocused();
  assert.ok((await input.boundingBox()).height > initial);
  assert.equal(await page.evaluate(() => window.communityFixture.calls.filter(call => call.payload.operation === 'comment_create').length), 0);
  await input.fill('A longer thought about the experiment.\n'.repeat(25));
  const long = await input.evaluate(el => ({ height: el.getBoundingClientRect().height, client: el.clientHeight, scroll: el.scrollHeight, overflow: getComputedStyle(el).overflowY }));
  assert.ok(long.height <= 160 && long.scroll > long.client); assert.equal(long.overflow, 'auto');
  await input.fill('Thank you for explaining this.'); assert.equal((await input.boundingBox()).height, initial);
  await form.getByRole('button', { name: 'Post comment', exact: true }).click();
  await expect(input).toHaveValue(''); await expect(form.getByRole('status')).toBeVisible();
  assert.equal((await input.boundingBox()).height, initial);
});

test('compact comment drafts restore, reflow on mobile and remain editable after a failed save', async t => {
  const page = await setup(t, '#/community/posts/post-0?comment=comment-2');
  const rootInput = page.locator('.community-comments > .community-comment-form textarea');
  const body = 'This is a longer saved thought about how we understand science and share an explanation. '.repeat(3);
  await rootInput.fill(body); await page.reload(); await expect(rootInput).toHaveValue(body);
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(async () => (await rootInput.boundingBox()).height).toBeLessThan(160);
  const wide = await rootInput.boundingBox();
  await page.setViewportSize({ width: 320, height: 568 });
  await expect.poll(async () => (await rootInput.boundingBox()).height).toBeGreaterThan(wide.height);
  assert.ok((await rootInput.boundingBox()).height <= 160);
  const own = page.locator('#community-comment-comment-2');
  await own.getByRole('button', { name: 'Comment options' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = own.locator('.community-comment-form'), input = edit.getByRole('textbox');
  await expect(input).toHaveValue('That is a lovely practical demonstration.');
  const draft = 'A revised explanation.\nWith a second detail.';
  await input.fill(draft); await page.evaluate(() => { window.communityFixture.failNext = true; });
  await edit.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(edit.getByRole('alert')).toBeVisible(); await expect(input).toHaveValue(draft); await expect(input).toBeEnabled();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  for (const button of await edit.locator('.community-comment-footer button').all()) {
    const box = await button.boundingBox(); assert.ok(box.height >= 44 && box.x >= 0 && box.x + box.width <= 320);
  }
  await edit.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(edit).toHaveCount(0);
});

test('a removed notification comment explains what happened and keeps the rest of the thread readable', async t => {
  const page = await setup(t, '#/community/posts/post-0?comment=removed');
  await expect(page.getByText('This comment is no longer available.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read all comments' })).toHaveCount(0);
  await expect(page.locator('#community-comment-comment-1')).toBeVisible();
});

test('a failed post keeps the retry button above the fixed navigation on a phone', async t => {
  const page = await setup(t, '#/activity/new', 'navigation');
  const publish = page.getByRole('button', { name: 'Publish post', exact: true });
  await page.getByLabel('Topic', { exact: true }).selectOption('33333333-3333-4333-8333-333333333333');
  await page.getByLabel('Your thoughts', { exact: true }).fill('Which way is north?');
  await page.evaluate(() => { window.communityFixture.failNext = true; });
  await publish.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect.poll(() => publish.evaluate(button => {
    const box = button.getBoundingClientRect();
    return box.bottom <= document.querySelector('.discovery-nav').getBoundingClientRect().top
      && button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
  await publish.click();
  await expect(page.locator('.community-post--detail .community-body')).toHaveText('Which way is north?');
});
