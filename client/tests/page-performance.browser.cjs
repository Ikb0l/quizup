const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';

async function fixture(t, path) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, [], 'No uncaught page errors'));
  await page.goto(base + path);
  return page;
}

async function chatStore(page) {
  await page.evaluate(async () => {
    const resource = performance.getEntriesByType('resource').map(item => item.name).filter(url => new URL(url).pathname === '/src/stores/chatStore.ts').at(-1);
    window.performanceChatStore = (await import(resource)).useChatStore;
  });
}

test('draft updates do not redraw the inbox; live unread and name updates still appear', async t => {
  const page = await fixture(t, '/tests/chat-inbox-harness.html');
  await expect(page.locator('.chat-inbox__row')).toBeVisible();
  await chatStore(page);
  await page.evaluate(() => {
    const original = window.performanceChatStore.getState().conversations[0];
    window.inboxNameReads = 0;
    window.performanceChatStore.setState({ conversations: Array.from({ length: 60 }, (_, index) => ({
      ...original, id: 'conversation-' + index, peerId: 'peer-' + index,
      peer: { ...original.peer, get displayName() { window.inboxNameReads++; return 'Learner ' + index; } },
    })) });
  });
  await expect(page.locator('.chat-inbox__row')).toHaveCount(60);
  await page.evaluate(async () => {
    window.inboxNameReads = 0;
    for (let index = 0; index < 12; index++) {
      window.performanceChatStore.setState({ drafts: { 'peer-0': 'Typing ' + index } });
      await new Promise(requestAnimationFrame);
    }
  });
  assert.equal(await page.evaluate(() => window.inboxNameReads), 0, 'Typing must not render unchanged inbox rows');
  await page.evaluate(() => window.performanceChatStore.setState(state => ({ conversations: state.conversations.map((conversation, index) => index === 0
    ? { ...conversation, unreadCount: 7, peer: { ...conversation.peer, displayName: 'Updated friend' } } : conversation) })));
  await expect(page.locator('.chat-inbox__row').first()).toContainText('Updated friend');
  await expect(page.locator('.chat-inbox__row').first().locator('.chat-unread')).toHaveText('7');
  await page.getByRole('button', { name: 'Unread', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unread', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('typing preserves rendered history while live message changes and reply actions remain current', async t => {
  const page = await fixture(t, '/tests/chat-harness.html');
  const input = page.locator('#chat-message-input');
  await expect(input).toBeEnabled();
  await chatStore(page);
  await page.evaluate(() => {
    window.messageBodyReads = 0;
    window.performanceChatStore.setState(state => ({ messages: state.messages.map(message => {
      const body = message.body;
      return { ...message, get body() { window.messageBodyReads++; return body; } };
    }) }));
  });
  await expect(page.locator('[data-message-id="message-60"]')).toContainText('Original message 60');
  await page.evaluate(() => { window.messageBodyReads = 0; });
  await input.pressSequentially('Smooth typing');
  await expect(input).toHaveValue('Smooth typing');
  assert.equal(await page.evaluate(() => window.messageBodyReads), 0, 'Unchanged message bubbles must not render while typing');
  await page.evaluate(() => window.performanceChatStore.setState(state => ({ messages: state.messages.map(message => message.id === 'message-60'
    ? { ...message, body: 'The latest message content' } : message) })));
  const latest = page.locator('[data-message-id="message-60"]');
  await expect(latest).toContainText('The latest message content');
  await latest.locator('.chat-message__options').click();
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.locator('.chat-composer__context')).toContainText('The latest message content');
  await expect(input).toBeFocused();
});

test('large topic searches reuse unchanged cards and keep parent search, follows and live edits', async t => {
  const page = await fixture(t, '/tests/client-polish-harness.html?screen=topics');
  await expect(page.locator('#topics-screen')).toBeVisible();
  await page.evaluate(async () => {
    window.topicNameReads = 0;
    const parents = Array.from({ length: 60 }, (_, index) => ({ id: 'subject-' + index, name: 'Subject ' + index, parentId: null }));
    const children = Array.from({ length: 540 }, (_, index) => ({ id: 'topic-' + index, parentId: 'subject-' + (index % 60),
      get name() { window.topicNameReads++; return 'Learning topic ' + index; }, description: 'Useful material' }));
    window.pageCacheFixture.categories.setState({ categories: [...parents, ...children] });
    const resource = performance.getEntriesByType('resource').map(item => item.name).filter(url => new URL(url).pathname === '/src/stores/topicFollowStore.ts').at(-1);
    (await import(resource)).useTopicFollowStore.setState({ topicIds: ['topic-0'] });
  });
  await page.getByRole('button', { name: 'All topics', exact: true }).click();
  await expect(page.locator('.topic-card')).toHaveCount(600);
  const search = page.getByRole('searchbox');
  await search.fill('Learn');
  await expect(page.locator('.topic-card')).toHaveCount(540);
  await page.evaluate(() => { window.topicNameReads = 0; });
  await search.fill('Learning');
  await search.fill('Learning topic');
  await expect(page.locator('.topic-card')).toHaveCount(540);
  assert.equal(await page.evaluate(() => window.topicNameReads), 0, 'Refining a search must reuse indexed names and unchanged cards');
  await search.fill('Subject 59');
  await expect(page.locator('.topic-card')).toHaveCount(10);
  await page.getByRole('button', { name: /^Following(?: · 1)?$/ }).click();
  await expect(search).toHaveValue('Subject 59');
  await expect(page.locator('.topic-card')).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(page.locator('.topic-card')).toHaveCount(1);
  await expect(page.locator('.topic-card')).toContainText('Learning topic 0');
  await page.evaluate(() => window.pageCacheFixture.categories.setState(state => ({ categories: state.categories.map(category => category.id === 'topic-0'
    ? { ...category, name: 'Renamed learning topic' } : category) })));
  await expect(page.locator('.topic-card')).toContainText('Renamed learning topic');
  await expect(page.locator('.topic-card')).toContainText('Subject 0');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('scrolling saves reading anchors without rebuilding unchanged conversation history', async t => {
  const page = await fixture(t, '/tests/chat-harness.html');
  await expect(page.locator('#chat-message-input')).toBeEnabled();
  await chatStore(page);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    window.messageDateReads = 0;
    window.performanceChatStore.setState(state => ({ messages: state.messages.map(message => {
      const createdAt = message.createdAt;
      return { ...message, get createdAt() { window.messageDateReads++; return createdAt; } };
    }) }));
  });
  await page.locator('.chat-thread__scroll').evaluate(el => { el.scrollTop = 150; });
  await page.waitForTimeout(100);
  const result = await page.evaluate(async () => {
    const element = document.querySelector('.chat-thread__scroll');
    window.messageDateReads = 0;
    for (let index = 0; index < 30; index++) {
      element.scrollTop = 150 + index * 8;
      await new Promise(requestAnimationFrame);
    }
    await new Promise(requestAnimationFrame);
    const state = window.performanceChatStore.getState();
    return { dateReads: window.messageDateReads, anchor: state.readingAnchors[state.peerId], top: element.scrollTop };
  });
  assert.equal(result.dateReads, 0, 'Anchor bookkeeping must not regroup or reformat unchanged message history');
  assert.equal(result.top, 382);
  assert.ok(result.anchor?.id && Number.isFinite(result.anchor.offset), 'The current reading anchor still gets saved');
  await page.evaluate(() => window.performanceChatStore.setState(state => ({ messages: state.messages.map(message => message.id === 'message-60'
    ? { ...message, body: 'Live update after scrolling' } : message) })));
  await expect(page.locator('[data-message-id="message-60"]')).toContainText('Live update after scrolling');
});
