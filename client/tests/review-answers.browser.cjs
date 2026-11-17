const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium,expect}=require(process.env.PLAYWRIGHT_MODULE||'playwright/test');
const base=process.env.CLIENT_TEST_URL||'http://localhost:5200';
async function fixture(t,language='en'){
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
 await page.goto(base+'/tests/review-answers-harness.html?lang='+language);await page.evaluate(()=>document.fonts.ready);
 await page.getByRole('button',{name:'Open saved review',exact:true}).click();await expect(page.locator('.duel-review-card')).toHaveCount(3);return page;
}
test('saved review answers use the full text column before live-match styles load, including narrow screens and large text',async t=>{
 for(const language of ['en','uz']){
  const page=await fixture(t,language);
  assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>r.name.includes('match-enhancements.css'))),false);
  for(const width of [320,390,768,1440]){
   await page.setViewportSize({width,height:900});
   const sizes=await page.locator('.duel-review-card .duel-answer').evaluateAll(rows=>rows.map(row=>{const r=row.getBoundingClientRect(),b=row.querySelector('.duel-answer__body').getBoundingClientRect();return{body:b.width,row:r.width,height:r.height,overflow:row.scrollWidth>row.clientWidth+1};}));
   assert.ok(sizes.every(s=>s.body>s.row*.65&&!s.overflow),language+' '+width+'px answers retain a readable text column');
   assert.ok(sizes.slice(0,4).every(s=>s.height<100),'Short answers remain compact');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  }
  await page.setViewportSize({width:320,height:844});await page.addStyleTag({content:'html{font-size:20px!important}'});
  assert.equal(await page.locator('.history-review').evaluate(e=>e.scrollWidth>e.clientWidth+1),false);
 }
});
test('saved review keeps correct, wrong and unanswered states, filtering, explanations and keyboard close',async t=>{
 const page=await fixture(t);const cards=page.locator('.duel-review-card');
 await expect(cards.nth(0)).toHaveAttribute('data-result','correct');await expect(cards.nth(1)).toHaveAttribute('data-result','wrong');await expect(cards.nth(2)).toHaveAttribute('data-result','unanswered');
 await expect(cards.nth(0).locator('.duel-answer--correct')).toContainText('Your answer');await expect(cards.nth(1).locator('.duel-answer--wrong')).toContainText('Your answer');await expect(cards.nth(1).locator('.duel-answer--correct')).toContainText('Correct answer');
 await expect(cards.nth(2).locator('.duel-answer[aria-pressed=true]')).toHaveCount(0);
 await cards.nth(0).locator('.duel-explanation summary').click();await expect(cards.nth(0).locator('.duel-explanation')).toContainText('passive infinitive');
 await page.getByRole('checkbox').check();await expect(cards).toHaveCount(2);await expect(cards.first()).toHaveAttribute('data-result','wrong');
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByRole('button',{name:'Open saved review',exact:true})).toBeFocused();
});
