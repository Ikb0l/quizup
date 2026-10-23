const {chromium,expect}=require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const fs=require('node:fs');
const path=require('node:path');
const dir=path.resolve(process.env.CONTENT_ADMIN_EVIDENCE || 'logs/admin-redesign-20261020/content');
fs.mkdirSync(dir,{recursive:true});
const base=process.env.ADMIN_TEST_URL || 'http://127.0.0.1:5361';
const entries=[
 ['questions','/questions','Questions'],['drafts','/questions/drafts','My question drafts'],
 ['editor','/questions/50000000-0000-4000-8000-000000000001','Edit question'],
 ['imports-upload','/questions/import','Import questions'],['imports-review','/questions/import?job=import-fixture','Import questions'],
 ['topics','/categories','Topics'],['topic-editor','/categories/40000000-0000-4000-8000-000000000001','English'],
 ['ai','/ai-questions','AI studio'],['home','/home-control','Home composer']
];
(async()=>{
 const browser=await chromium.launch({headless:true});const results=[];
 for(const [name,route,title] of entries){
  const page=await browser.newPage({viewport:{width:1280,height:960},reducedMotion:'reduce'});const errors=[];const blocked=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',e=>{if(e.type()==='error')errors.push(e.text())});
  await page.route('**/*',r=>{const u=new URL(r.request().url());if((u.protocol==='http:'||u.protocol==='https:')&&(!['127.0.0.1','localhost'].includes(u.hostname)||u.pathname.startsWith('/v2/'))){blocked.push(u.pathname);return r.abort();}return r.continue();});
  try{
   await page.goto(base+'/tests/content-design-harness.html?route='+encodeURIComponent(route));
   await expect(page.getByRole('heading',{name:title,exact:true,level:1})).toBeVisible({timeout:30000});
   if(name==='editor')await expect(page.frameLocator('iframe').getByText('She has gone to school.',{exact:true})).toBeVisible({timeout:20000});
   await page.screenshot({path:path.join(dir,name+'-1280.png'),fullPage:true,timeout:60000});
   for(const width of name.includes('editor')||name.startsWith('imports')||name==='ai'?[1280,390,320]:[1280,390]){
    await page.setViewportSize({width,height:960});await page.waitForTimeout(80);
    const size=await page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('main *')].filter(e=>{const r=e.getBoundingClientRect();return r.right>innerWidth+1&&r.width>0&&getComputedStyle(e).position!=='fixed'}).slice(0,10).map(e=>({tag:e.tagName,class:e.className,width:e.getBoundingClientRect().width}))}));
    results.push({name,width,...size});
    if(width!==1280)await page.screenshot({path:path.join(dir,name+'-'+width+'.png'),fullPage:true,timeout:60000});
   }
   if(name==='questions'){
    await page.setViewportSize({width:1280,height:960});
    await page.getByRole('checkbox',{name:'Select all questions on this page'}).check();await expect(page.getByRole('group',{name:'Selected question actions'})).toBeVisible();
    await page.getByText('Question bank readiness and selection',{exact:true}).click();await expect(page.getByRole('button',{name:'Refresh readiness'})).toBeVisible();
    await page.getByRole('navigation',{name:'Question workspace'}).getByRole('link',{name:'My drafts',exact:true}).click();await expect(page.getByRole('heading',{name:'My question drafts'})).toBeVisible();
    await page.getByRole('navigation',{name:'Question workspace'}).getByRole('link',{name:'Imports',exact:true}).click();await expect(page.getByRole('heading',{name:'Import questions'})).toBeVisible();
   }
   if(name==='editor'){
    await page.getByRole('radio',{name:'Correct answer 3',exact:true}).check();await expect(page.getByRole('radio',{name:'Correct answer 3',exact:true})).toBeChecked();
    await page.getByText('Selection and learning',{exact:true}).click();await expect(page.getByText('Question family (optional)',{exact:true})).toBeVisible();
   }
   if(name==='imports-upload'){
    await page.getByLabel('Question data file').setInputFiles({name:'sample.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify([{questionText:'Which number is prime?',options:['2','4'],correctIndex:0,category:'english',difficulty:'easy',questionType:'mcq'}]))});
    await expect(page.getByRole('heading',{name:'sample.json'})).toBeVisible({timeout:20000});await page.getByText('Column mapping',{exact:true}).click();await expect(page.getByLabel('Map questionText')).toBeVisible();
   }
   if(name==='imports-review')await expect(page.getByRole('button',{name:'Publish 246 questions'})).toBeDisabled();
   if(name==='ai'){
    await page.setViewportSize({width:1280,height:960});await page.getByRole('tab',{name:'Review queue',exact:true}).click();await expect(page.getByRole('list',{name:'Answer options'}).first()).toBeVisible();await page.getByText('Explanation and sources',{exact:true}).first().click();await expect(page.getByText('Review this explanation against the source before approving.').first()).toBeVisible();await page.screenshot({path:path.join(dir,'ai-review-1280.png'),fullPage:true,timeout:60000});
    for(const width of [390,320]){await page.setViewportSize({width,height:960});await page.waitForTimeout(200);results.push({name:'ai-review',width,...await page.evaluate(()=>({viewport:innerWidth,scroll:document.documentElement.scrollWidth}))});await page.screenshot({path:path.join(dir,'ai-review-'+width+'.png'),fullPage:true,timeout:60000});}
   }
   if(name==='home'){
    await page.getByRole('button',{name:'Sections',exact:true}).click();const preview=page.getByRole('complementary',{name:'Draft content preview'});await expect(preview.getByText('Quick match',{exact:true})).toBeVisible();
    const row=page.locator('.home-composer__list-row').filter({hasText:'Quick match'});await row.getByRole('button',{name:'Visible',exact:true}).click();await expect(preview.getByText('Quick match',{exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Publish Draft',exact:true})).toBeEnabled();await page.screenshot({path:path.join(dir,'home-edited-390.png'),fullPage:true,timeout:60000});
   }
   results.push({name,interactions:'passed',errors,blocked});console.log(name+' checked; errors='+errors.length);
  }catch(error){results.push({name,error:String(error),errors,blocked});console.error(name+': '+error);await page.screenshot({path:path.join(dir,name+'-failure.png'),fullPage:true,timeout:60000}).catch(()=>{});}
  await page.close();fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify(results,null,2));
 }
 await browser.close();const failures=results.filter(r=>r.error||r.scroll>r.viewport+1||r.errors?.length||r.blocked?.length);console.log(JSON.stringify({checks:results.length,failures},null,2));if(failures.length)process.exitCode=1;
})();
