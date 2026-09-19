const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {validateCommunityJpeg,validateProfileJpeg}=require('../../build/main/profile-policy');
const {rpcCommunityMedia,rpcAdminCommunityMedia,rpcCommunityWrite}=require('../../build/main/community');
const jpeg=require('./media-fixture.cjs');
const user='11111111-1111-4111-8111-111111111111';
const logger={error(){},warn(){},info(){},debug(){}};
test('community media accepts bounded canonical JPEG and preserves stricter avatar rules',()=>{
 assert.equal(validateCommunityJpeg(jpeg).width,256);assert.equal(validateProfileJpeg(jpeg,'avatar').height,256);
 for(const invalid of ['https://example.com/image.jpg','data:image/svg+xml;base64,PHN2Zy8+','data:image/png;base64,AAAA',jpeg+'AAAA',jpeg.slice(0,-5),jpeg.replace('base64,','base64,\n'),'x'.repeat(270000)])assert.throws(()=>validateCommunityJpeg(invalid),/COMMUNITY_IMAGE_INVALID/);
 const b=Buffer.from(jpeg.slice(23),'base64'),sof=b.indexOf(Buffer.from([255,192]));
 const oversized=Buffer.from(b);oversized.writeUInt16BE(1281,sof+7);
 assert.throws(()=>validateCommunityJpeg('data:image/jpeg;base64,'+oversized.toString('base64')),/COMMUNITY_IMAGE_INVALID/);
 const metadata=Buffer.concat([b.subarray(0,2),Buffer.from([255,225,0,4,65,65]),b.subarray(2)]);
 assert.throws(()=>validateCommunityJpeg('data:image/jpeg;base64,'+metadata.toString('base64')),/COMMUNITY_IMAGE_INVALID/);
});
test('media endpoints reject anonymous, malformed, arbitrary URL and admin upload requests before storage',()=>{
 const ctx={userId:user};
 assert.throws(()=>rpcCommunityMedia({},logger,{},'{}'),/Authentication required/);
 for(const req of [{operation:'read',imageId:'bad'},{operation:'read',imageId:user,url:'https://example.com'}, {operation:'upload',requestId:user,dataUrl:'data:image/svg+xml;base64,AAAA'}, {operation:'delete',imageId:user}]){
  assert.throws(()=>rpcCommunityMedia(ctx,logger,{},JSON.stringify(req)),/COMMUNITY_(INVALID|IMAGE_INVALID)/);
 }
 assert.throws(()=>rpcAdminCommunityMedia(ctx,logger,{},JSON.stringify({operation:'upload',requestId:user,dataUrl:jpeg})),/COMMUNITY_INVALID/);
 assert.throws(()=>rpcCommunityWrite(ctx,logger,{},JSON.stringify({operation:'reaction',requestId:user,images:[]})),/COMMUNITY_INVALID/);
});
test('upload uses validated pixels and stable content hash; SQL quota errors remain actionable',()=>{
 let params;
 const nk={sha256Hash:v=>createHash('sha256').update(v).digest('hex'),sqlQuery(sql,args){assert.match(sql,/community_media_upload/);params=args;return[{result:JSON.stringify({image:{id:user,width:256,height:256,alt:''}})}];}};
 assert.equal(JSON.parse(rpcCommunityMedia({userId:user},logger,nk,JSON.stringify({operation:'upload',requestId:user,dataUrl:jpeg}))).image.id,user);
 assert.deepEqual(params.slice(0,2),[user,user]);assert.equal(params[3],jpeg.slice(23));assert.equal(params[4],256);
 nk.sqlQuery=()=>{throw Error('COMMUNITY_IMAGE_QUOTA');};assert.throws(()=>rpcCommunityMedia({userId:user},logger,nk,JSON.stringify({operation:'upload',requestId:user,dataUrl:jpeg})),/COMMUNITY_IMAGE_QUOTA/);
});
