const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5200';
async function pageFor(t, query) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await page.route('**/v2/**', route => route.abort());
  await page.goto(base + '/tests/client-polish-harness.html?' + query);
  await expect(page.locator('main')).toBeVisible();
  return page;
}
test('document language follows initial Uzbek and subsequent language changes', async t => {
  const page = await pageFor(t, 'screen=settings&lang=uz');
  await expect(page.locator('html')).toHaveAttribute('lang', 'uz');
  await expect(page.getByRole('heading', { name: 'Sozlamalar', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'EN English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await page.getByRole('button', { name: "UZ O'zbek" }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'uz');
});
test('Home respects hidden configurable sections without duplicating visible rows', async t => {
  const page = await pageFor(t, 'screen=home&quick');
  const play = page.locator('.home-lobby__action-row').filter({ hasText: /^Play$/ });
  const rankings = page.locator('.home-lobby__action-row').filter({ hasText: /^Rankings$/ });
  await expect(play).toHaveCount(1); await expect(rankings).toHaveCount(1);
  await page.evaluate(async () => {
    const { useHomeStore } = await import('/src/stores/homeStore.ts');
    useHomeStore.setState({ config: { sections: [], banners: [], featuredCategories: [], featuredTournaments: [] }, isLoading: false, error: false });
  });
  await expect(play).toHaveCount(0); await expect(rankings).toHaveCount(0);
  await expect(page.locator('.discovery-nav__play')).toBeVisible();
  await page.evaluate(async () => {
    const { useHomeStore } = await import('/src/stores/homeStore.ts');
    useHomeStore.setState(state => ({ config: { ...state.config, sections: [{ sectionKey: 'quick_match', name: 'Play', displayOrder: 1 }, { sectionKey: 'leaderboard_preview', name: 'Rankings', displayOrder: 2 }] } }));
  });
  await expect(play).toHaveCount(1); await expect(rankings).toHaveCount(1);
});
