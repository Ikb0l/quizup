const test=require('node:test'),assert=require('node:assert/strict');
const {rpcCategoryImage,storeCategoryImage,validateCategoryArtworkId}=require('../../build/main/category-images.js');
const jpeg='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAEAAQADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAQG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnYCxmQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH/9k=';
const logger={warn(){},error(){},info(){},debug(){}};
const id='11111111-1111-4111-8111-111111111111';
test('category media rejects unauthenticated access and uploads/enumeration by regular players',()=>{
 const nk={storageRead:()=>[],sqlQuery:()=>[]};
 assert.throws(()=>rpcCategoryImage({},logger,nk,JSON.stringify({operation:'read',id})),/Authentication/);
 for(const operation of ['upload','list'])assert.throws(()=>rpcCategoryImage({userId:'player',env:{}},logger,nk,JSON.stringify({operation,dataUrl:jpeg})),/admin|Admin|permission|Unauthorized|Telegram/);
});
test('artwork references support removal and reject forged or missing identifiers',()=>{
 assert.equal(validateCategoryArtworkId({},null),null);
 assert.throws(()=>validateCategoryArtworkId({},'https://example.com/image.jpg'),/Invalid/);
 assert.throws(()=>validateCategoryArtworkId({sqlQuery:()=>[]},id),/unavailable/);
 assert.equal(validateCategoryArtworkId({sqlQuery:()=>[{id}]},id),id);
});
test('uploads deduplicate validated pixels and do not retain control characters in filenames',()=>{
 const nk={uuidv4:()=>id,sha256Hash:()=> 'a'.repeat(64),sqlQuery(sql,params){assert.match(sql,/ON CONFLICT/);assert.equal(params[2],jpeg.slice(23));assert.equal(params[5],'Topic');return[{id,width:256,height:256}];}};
 assert.equal(storeCategoryImage(nk,'author',jpeg,'  Topic\u0000 ').id,id);
 for(const value of ['https://example.com/a.jpg','data:image/svg+xml;base64,AAAA',jpeg.slice(0,-20)])assert.throws(()=>storeCategoryImage(nk,'author',value,'x'));
});
