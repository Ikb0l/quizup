const test=require('node:test'),assert=require('node:assert/strict');
const {chromium,expect}=require(process.env.PLAYWRIGHT_MODULE||'playwright/test');
const base=process.env.ADMIN_TEST_URL||'http://127.0.0.1:5361';
test('organizer can inspect all 70 rewards, add a complete theme, edit requirements and save the draft',async t=>{
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:1440,height:1000},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/tests/season-harness.html');
  await page.getByRole('button',{name:'Rewards',exact:true}).click();
  await page.getByLabel('Reward theme',{exact:true}).selectOption('');
  await expect(page.locator('.season-cosmetic-library__item')).toHaveCount(70);
  await page.getByLabel('Reward theme',{exact:true}).selectOption('nocturne');
  await page.getByRole('button',{name:'Add theme rewards',exact:true}).click();
  await expect(page.getByLabel('Cosmetic 4 name (EN)',{exact:true})).toHaveValue('Midnight Scholar');
  await expect(page.getByLabel('Cosmetic 8 installed artwork',{exact:true})).toHaveValue('/assets/seasons/season_nocturne_realm.svg');
  await page.getByLabel('Rule 2 qualifying games',{exact:true}).fill('4');
  await page.getByRole('button',{name:'Save draft',exact:true}).click();
  await expect(page.getByText('Saved revision 8',{exact:true})).toBeVisible();
  await expect(page.getByLabel('Rule 2 qualifying games',{exact:true})).toHaveValue('4');
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:1000});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'reward editor fits '+width);
  }
  const images=await page.locator('.season-cosmetic-library__item img').evaluateAll(async nodes=>{await Promise.all(nodes.map(node=>node.decode()));return nodes.map(node=>node.naturalWidth);});
  assert.ok(images.every(size=>size>0));
  await page.getByRole('button',{name:'Remove cosmetic 4',exact:true}).click();
  await expect(page.getByLabel('Rule 2 cosmetic',{exact:true})).not.toHaveValue('season_nocturne_title');
  await page.getByRole('button',{name:'Save draft',exact:true}).click();await expect(page.getByText('Saved revision 9',{exact:true})).toBeVisible();
  assert.deepEqual(errors,[]);
});
test('view-only organizers can browse artwork without changing a draft',async t=>{
  const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage();
  await page.goto(base+'/tests/season-harness.html?view-only');await page.getByRole('button',{name:'Rewards',exact:true}).click();
  await expect(page.getByRole('button',{name:'Add theme rewards',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Add Dawn Chaser',exact:true})).toBeDisabled();
});
