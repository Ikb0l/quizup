const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const {mkdirSync,writeFileSync,statSync,unlinkSync} = require('node:fs');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const families = ['first_completion','completed_sessions','correct_answers','learning_days','topic_breadth','human_wins','perfect_match','corrected_items','tournament_debut','tournament_champion'];
(async()=>{
 const browser=await chromium.launch({headless:true,args:['--enable-unsafe-swiftshader']});
 try {
  const page=await browser.newPage(); page.on('pageerror',e=>{throw e});
  await page.goto((process.env.CLIENT_TEST_URL||'http://localhost:5200')+'/tests/award-export.html');
  await page.waitForFunction(()=>typeof window.renderAward==='function');
  const out=path.join(root,'client/public/assets/achievements');mkdirSync(out,{recursive:true});
  for(const family of families) for(let tier=1;tier<=4;tier++) {
   const png=await page.evaluate(({family,tier})=>window.renderAward(family,tier),{family,tier});
   const source=path.join(out,family+'-'+tier+'.png'),target=source.replace('.png','.webp');
   writeFileSync(source,Buffer.from(png.split(',')[1],'base64'));
   execFileSync('ffmpeg',['-y','-v','error','-i',source,'-c:v','libwebp','-quality','90','-compression_level','6','-frames:v','1',target]);
   if(statSync(target).size>75000)throw Error('Poster exceeds budget: '+target);
   unlinkSync(source);console.log(family,tier,statSync(target).size);
  }
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
