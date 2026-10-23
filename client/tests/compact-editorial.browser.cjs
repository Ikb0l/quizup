const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://127.0.0.1:5343';
async function open(t, harness, motion = 'reduce', lang = 'en') {
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: motion });
  const errors = []; page.on('pageerror', e => errors.push(e.message)); t.after(() => assert.deepEqual(errors, []));
  await page.goto(base + '/tests/' + harness + '?lang=' + lang);
  return page;
}
const sizes = [[320,568],[390,844],[768,1024],[1024,768],[1440,900],[844,390]];
test('rounded announcements stay centered, opaque and reachable across portrait, desktop, landscape and enlarged text', async t => {
  const page = await open(t, 'announcements-harness.html');
  await page.locator('.announcement-home__notice').click();
  const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible();
  assert.ok(await page.locator('.announcement-detail__title').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))<=24);
  // Host viewport measurements may lag an orientation change; the popup must not.
  await page.evaluate(()=>document.documentElement.style.setProperty('--tg-viewport-height','1200px'));
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    const geometry = await dialog.evaluate(el => { const b=el.getBoundingClientRect(),s=getComputedStyle(el);return {x:b.x,y:b.y,w:b.width,h:b.height,vw:innerWidth,vh:innerHeight,r:parseFloat(s.borderRadius),opacity:s.opacity,bg:s.backgroundColor,overflow:document.documentElement.scrollWidth>innerWidth}; });
    assert.ok(geometry.x>=15 && geometry.y>=19, JSON.stringify(geometry));
    assert.ok(geometry.w<=width-30 && geometry.h<=height-38, JSON.stringify(geometry));
    assert.ok(Math.abs(geometry.y+geometry.h/2-height/2)<2, JSON.stringify(geometry));
    assert.ok(geometry.r>=20); assert.equal(geometry.opacity,'1'); assert.equal(geometry.bg,'rgb(255, 255, 255)'); assert.equal(geometry.overflow,false);
  }
  await page.setViewportSize({width:320,height:568});
  await page.evaluate(()=>{document.documentElement.style.fontSize='200%';window.announcementFixture.item.document.body.en='A readable announcement with every detail available.\n\n'.repeat(30);window.dispatchEvent(new Event('focus'));});
  await expect(page.locator('.announcement-reading > summary')).toBeVisible();
  await page.locator('.announcement-reading > summary').click();
  await expect.poll(()=>page.locator('.announcement-copy').innerText()).toMatch(/every detail available/);
  assert.equal(await page.locator('.duel-dialog__body').evaluate(el=>el.scrollHeight>el.clientHeight),true);
  await page.locator('.announcement-actions button').scrollIntoViewIfNeeded();
  await expect(page.getByRole('button',{name:'Close',exact:true})).toBeInViewport();
  await expect(page.locator('.announcement-actions button')).toBeInViewport();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(page.locator('.announcement-home__notice')).toBeFocused();
});
test('paper wave is brief, stops on interaction and respects system and app reduced motion', async t => {
  const page = await open(t, 'announcements-harness.html', 'no-preference');
  await page.locator('.announcement-home__notice').click(); const dialog=page.getByRole('dialog');
  await expect(dialog).toHaveCSS('animation-name','announcement-paper-wave');
  const timing=await dialog.evaluate(el=>el.getAnimations().find(a=>a.animationName==='announcement-paper-wave').effect.getTiming());
  assert.ok(timing.duration<=5000); assert.equal(timing.iterations,1);
  await expect(dialog).toHaveCSS('opacity','1');
  await page.locator('.announcement-detail__title').click(); await expect(dialog).toHaveCSS('animation-name','none');
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await page.emulateMedia({reducedMotion:'reduce'});await page.locator('.announcement-home__notice').click();
  assert.equal(await dialog.evaluate(el=>el.getAnimations({subtree:true}).length),0);
  await page.getByRole('button',{name:'Close',exact:true}).click(); await page.emulateMedia({reducedMotion:'no-preference'});
  await page.evaluate(()=>document.documentElement.classList.add('reduced-motion'));await page.locator('.announcement-home__notice').click();
  assert.equal(await dialog.evaluate(el=>el.getAnimations({subtree:true}).length),0);
});
test('a long notice without action buttons can expand and close entirely with the keyboard', async t => {
  const page = await open(t, 'announcements-harness.html');
  await expect(page.locator('.announcement-home__notice')).toBeVisible();
  await page.evaluate(()=>{window.announcementFixture.item.document.body.en='Keep the complete announcement accessible. '.repeat(20);window.announcementFixture.item.document.actions=[];});
  await page.locator('.announcement-home__notice').click();
  const close=page.getByRole('button',{name:'Close',exact:true}), summary=page.locator('.announcement-reading > summary');
  await expect(close).toBeFocused(); await page.keyboard.press('Tab'); await expect(summary).toBeFocused();
  await page.keyboard.press('Enter'); await expect(page.locator('.announcement-reading')).toHaveAttribute('open','');
  await page.keyboard.press('Tab'); await expect(close).toBeFocused();
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.announcement-home__notice')).toBeFocused();
});
test('invitation has one primary action area, readable deadlines and expandable rules in both languages', async t => {
  for(const lang of ['en','uz']) {
    const page=await open(t,'tournament-motion-harness.html','reduce',lang);
    await expect(page.locator('#tournament-detail-screen')).toBeVisible({timeout:20000});
    await page.evaluate(()=>window.tournamentMotionFixture.invitation());
    const invitation=page.locator('.tournament-invitation'); await expect(invitation).toHaveCount(1);
    await expect(page.locator('.tdetail-action')).toHaveCount(0);
    for(const [width,height] of sizes) {
      await page.setViewportSize({width,height});
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      const buttons=await invitation.locator('.tournament-invitation-actions button').evaluateAll(els=>els.map(el=>({h:el.getBoundingClientRect().height,over:el.scrollWidth>el.clientWidth+1})));
      assert.ok(buttons.every(b=>b.h>=44&&!b.over));
    }
    await page.setViewportSize({width:390,height:844});
    await expect(invitation.locator('details')).not.toHaveAttribute('open');
    await invitation.locator('summary').click(); await expect(invitation.locator('details')).toHaveAttribute('open','');
    await page.locator('.tdetail-rules > summary').click(); await expect(page.locator('.tdetail-facts')).toBeVisible();
    await invitation.locator('.tdetail-button').click();
    await expect(invitation.locator('.tdetail-button')).toHaveText(lang==='en'?'Check in':'Qatnashishni tasdiqlash');
    assert.equal(await page.evaluate(()=>window.tournamentMotionFixture.calls.filter(c=>c.id==='respond_tournament_invitation'&&c.payload.action==='accept').length),1);
    await invitation.locator('.tdetail-button').click();
    await expect(page.locator('.tdetail-action')).toBeVisible();
    assert.equal(await page.evaluate(()=>window.tournamentMotionFixture.calls.filter(c=>c.id==='respond_tournament_invitation'&&c.payload.action==='check_in').length),1);
    for (const status of [null,'declined','revoked','expired']) {
      await page.evaluate(status=>window.tournamentMotionFixture.invitation(status,'mixed'),status);
      await expect(page.locator('.tdetail-action .tdetail-button')).toBeVisible();
    }
  }
});
