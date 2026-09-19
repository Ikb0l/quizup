const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=require('node:path').resolve(__dirname,'../../..');
const src=fs.readFileSync(root+'/admin/src/pages/HomeControlPage.tsx','utf8');
const start=src.indexOf('  const handlePublishDraft = async () => {');
const end=src.indexOf('\n  if (isLoading)',start);
const calls=[],errors=[];let createCount=0, invalidations=0;
const ctx={
 data:{},currentDraft:{banners:[{id:null,title:'First'},{id:null,title:'Second'}]},hasDraftChanges:true,
 bannerDiff:{created:2,updated:0,deleted:0},featuredChanged:false,sectionsChanged:false,banners:[],
 confirmAction:async()=>true,setIsPublishing:()=>{},buildBannerInput:b=>b,
 createBanner:async b=>{if(++createCount===2)throw new Error('Simulated timeout');calls.push(b.title);return {success:true,banner:{id:'banner-'+createCount,title:b.title}}},
 updateBanner:async()=>{},deleteBanner:async()=>{},queryClient:{invalidateQueries:async()=>{invalidations++}},HOME_CONTROL_SNAPSHOT_QUERY_KEY:[],
 refetch:async()=>({}),resetDraftFromSnapshot:()=>{},toastSuccess:()=>{},toastError:e=>errors.push(e),getErrorMessage:e=>e.message
};
const ts=require(root+'/client/node_modules/typescript');
vm.runInNewContext(ts.transpileModule(src.slice(start,end)+'\nglobalThis.publish=handlePublishDraft;',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,ctx);
(async()=>{await ctx.publish();assert.deepEqual(calls,['First']);assert.equal(invalidations,0);await ctx.publish();assert.deepEqual(calls,['First','First','Second']);console.log('VERIFIED partial publish retry duplicates first banner:',JSON.stringify(calls),'error=',errors[0]);})().catch(e=>{console.error(e);process.exitCode=1});
