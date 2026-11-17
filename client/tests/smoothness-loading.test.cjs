const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {loadTs} = require('./load-ts.cjs');
const {preloadable, assetPreload, createAssetWarmer, canPrefetch} = loadTs(path.join(__dirname,'../src/lib/preload.ts'));
const {collectScreenAssets} = loadTs(path.join(__dirname,'../build/screen-urls.ts'));
const {readLocale,missingResources} = loadTs(path.join(__dirname,'../build/locale-resources.ts'));
const i18next = require('i18next');

test('concurrent resource loads share a response and a failed request can be retried', async () => {
 let calls=0, reject;
 const module = {default:'screen'};
 const loader=preloadable(()=>{calls++;return calls===1?new Promise((_,r)=>{reject=r}):Promise.resolve(module)});
 loader.preload(); const pending=loader.load(); assert.equal(calls,1);
 reject(new Error('offline')); await assert.rejects(pending,/offline/);
 assert.equal(await loader.load(),module); assert.equal(calls,2);
 loader.preload(); assert.equal(calls,2);
});
test('screen warmup consumes a low-priority HTTP response without evaluating its code and retries failures', async () => {
 let calls=0, reads=0;
 const warm=assetPreload('/assets/People.js',async(url,options)=>{
  assert.equal(url,'/assets/People.js'); assert.equal(options.priority,'low'); assert.equal(options.credentials,'same-origin');
  calls++;
  if(calls===1) throw new Error('offline');
  return {ok:true,arrayBuffer:async()=>{reads++;return Buffer.from('throw new Error("must not execute")');}};
 });
 await assert.rejects(warm.load(),/offline/);
 await Promise.all([warm.load(),warm.load()]);
 assert.equal(calls,2); assert.equal(reads,1);
 warm.preload(); assert.equal(calls,2);
});
test('an HTTP error response does not count as a warmed screen',async()=>{
 let calls=0;
 const warm=assetPreload('/assets/People.js',async()=>({ok:++calls>1,status:503,arrayBuffer:async()=>new ArrayBuffer(0)}));
 await assert.rejects(warm.load(),/503/); await warm.load(); assert.equal(calls,2);
});
test('dependency manifests include static code and CSS, deduplicate cycles and exclude dynamic routes',()=>{
 const chunk=(imports=[],css=[],dynamicImports=[])=>({type:'chunk',imports,dynamicImports,viteMetadata:{importedCss:new Set(css)}});
 const files=collectScreenAssets({
  'people.js':chunk(['shared.js','external-package'],['people.css'],['admin.js']),
  'shared.js':chunk(['people.js'],['shared.css']),
  'admin.js':chunk([],['admin.css']),
 },'people.js');
 assert.deepEqual([...files].sort(),['people.css','people.js','shared.css','shared.js']);
});
test('dependency warming shares assets and limits concurrency until response bodies finish',async()=>{
 const calls=[], release=[];
 const warm=createAssetWarmer(async url=>{
  calls.push(url);
  return {ok:true,arrayBuffer:()=>new Promise(resolve=>release.push(()=>resolve(new ArrayBuffer(0))))};
 });
 const done=Promise.all(['a','b','a','c','d'].map(warm));
 await new Promise(setImmediate);
 assert.deepEqual(calls,['a','b','c']);
 release.shift()(); await new Promise(setImmediate);
 assert.deepEqual(calls,['a','b','c','d']);
 release.splice(0).forEach(resolve=>resolve()); await done;
 await warm('d'); assert.equal(calls.length,4);
});
test('paused dependency warming remains retryable when visibility or connection preferences recover',async()=>{
 let allowed=false,calls=0;
 const warm=createAssetWarmer(async()=>({ok:true,arrayBuffer:async()=>{calls++;return new ArrayBuffer(0)}}),()=>allowed);
 await assert.rejects(warm('asset'),/paused/); assert.equal(calls,0);
 allowed=true;await warm('asset');assert.equal(calls,1);
});
test('speculative loading respects save-data and constrained connections',()=>{
 assert.equal(canPrefetch({saveData:true}),false);
 assert.equal(canPrefetch({effectiveType:'slow-2g'}),false);
 assert.equal(canPrefetch({effectiveType:'2g'}),false);
 assert.equal(canPrefetch({effectiveType:'4g'}),true);
 assert.equal(canPrefetch(),true);
});
test('preloaded feedback art uses the same canonical public URL as the rendered effect',()=>{
 const feedback=fs.readFileSync(path.join(__dirname,'../src/components/game/MatchFeedbackView.tsx'),'utf8');
 const preload=fs.readFileSync(path.join(__dirname,'../src/lib/gameplay/revealMotion.ts'),'utf8');
 assert.match(feedback,/const leaderFireUrl = '\/art\/effects\/leader-fire\.webp'/);
 assert.match(preload,/artwork\.src = `\/art\/effects\/\$\{name\}`/);
 assert.doesNotMatch(feedback,/public\/art\/effects\/leader-fire\.webp/);
});
function keys(value,prefix='') {return Object.entries(value).flatMap(([key,v])=>v&&typeof v==='object'&&!Array.isArray(v)?keys(v,prefix+key+'.'):[prefix+key]);}
test('one downloaded dictionary preserves every existing translation and fallback, including plurals', async()=>{
 const directory=path.join(__dirname,'../src/lib/i18n/locales');
 const en=readLocale(directory,'en'),uz=readLocale(directory,'uz');
 const old=i18next.createInstance();
 await old.init({lng:'en',fallbackLng:['uz','en'],resources:{en:{translation:en},uz:{translation:uz}},interpolation:{escapeValue:false}});
 const allKeys=new Set([...keys(en),...keys(uz)].flatMap(key=>[key,key.replace(/_(one|other|zero|two|few|many)$/,'')]));
 for(const language of ['en','uz']) {
  const optimized=i18next.createInstance();
  await optimized.init({lng:language,fallbackLng:['uz','en'],resources:language==='en'
   ? {en:{translation:en},uz:{translation:missingResources(uz,en)}}
   : {uz:{translation:uz},en:{translation:missingResources(en,uz)}},interpolation:{escapeValue:false}});
  await old.changeLanguage(language);await optimized.changeLanguage(language);
  for(const key of allKeys) for(const count of [undefined,0,1,2,5]) {
   const options=count===undefined?{}:{count};
   assert.deepEqual(optimized.t(key,options),old.t(key,options),`${language}:${key}:${count}`);
  }
 }
});
