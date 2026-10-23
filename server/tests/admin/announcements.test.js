const test = require('node:test');
const assert = require('node:assert/strict');
const { validateAnnouncement, rpcAnnouncementsRead, rpcAnnouncementMedia } = require('../../build/main/announcements');
const id = '11111111-1111-4111-8111-111111111111';
const document = () => ({ purpose:'tip', title:{en:'Learn',uz:'O‘rganing'},body:{en:'**Safe** <script>text</script>',uz:'Matn'},images:[],actions:[],audience:{kind:'everyone'},startsAt:null,endsAt:null,popup:false });
test('announcement contracts allow unfinished drafts and require complete bilingual publications', () => {
  const draft = { ...document(),title:{en:'',uz:''},body:{en:'',uz:''},audience:{kind:'users',userIds:[]} };
  assert.doesNotThrow(() => validateAnnouncement(draft,false));
  assert.throws(() => validateAnnouncement(draft,true), /ANNOUNCEMENT_INVALID/);
  assert.equal(validateAnnouncement(document()).body.en,'**Safe** <script>text</script>');
  assert.throws(() => validateAnnouncement({...document(),images:Array(5).fill({id,alt:{en:'Image',uz:'Rasm'}})}),/ANNOUNCEMENT_INVALID/);
  assert.throws(() => validateAnnouncement({...document(),startsAt:'2030-01-02T00:00:00Z',endsAt:'2030-01-01T00:00:00Z'}),/ANNOUNCEMENT_INVALID/);
});
test('announcement actions cannot carry external/script URLs, malformed competition IDs or oversized bodies', () => {
  for (const action of [{kind:'url',target:'javascript:alert(1)'},{kind:'screen',target:'https://example.com'},{kind:'tournament',target:'not-an-id'}])
    assert.throws(() => validateAnnouncement({...document(),actions:[{...action,label:{en:'Open',uz:'Ochish'}}]}),/ANNOUNCEMENT_INVALID/);
  assert.throws(() => validateAnnouncement({...document(),body:{en:'a'.repeat(6001),uz:'text'}}),/ANNOUNCEMENT_INVALID/);
});
test('announcement reads require authentication and media writes require verified editor capability', () => {
  const logger={info(){},warn(){},error(){},debug(){}},nk={sqlQuery:()=>[],storageRead:()=>[]};
  assert.throws(() => rpcAnnouncementsRead({},logger,nk,'{"view":"home"}'),/Authentication/);
  assert.throws(() => rpcAnnouncementMedia({userId:id,env:{}},logger,nk,JSON.stringify({operation:'upload',dataUrl:'data:image/svg+xml;base64,AAAA'})),/admin|Admin|permission|Unauthorized|Telegram/);
});
test('visible Activity refresh returns all sixty authorized rows without normal page truncation', () => {
  const logger={info(){},warn(){},error(){},debug(){}};
  const ids=Array.from({length:60},(_,index)=>'00000000-0000-4000-8000-'+String(index).padStart(12,'0'));
  let reads=0;
  const nk={storageRead:()=>[],storageWrite:()=>[],sqlQuery(sql,parameters){reads++;assert.match(sql,/announcement_available\(a,\$1,true\)/);assert.match(sql,/jsonb_array_elements_text/);assert.deepEqual(JSON.parse(parameters[1]),ids);return ids.map(id=>({id,document:JSON.stringify(document())}));}};
  const result=JSON.parse(rpcAnnouncementsRead({userId:id},logger,nk,JSON.stringify({view:'activity_refresh',ids})));
  assert.equal(result.items.length,60);assert.equal(reads,1);
  assert.throws(()=>rpcAnnouncementsRead({userId:id},logger,nk,JSON.stringify({view:'activity_refresh',ids:[...ids,id]})),/ANNOUNCEMENT_INVALID/);
  assert.throws(()=>rpcAnnouncementsRead({userId:id},logger,nk,JSON.stringify({view:'activity_refresh',ids:['invalid']})),/ANNOUNCEMENT_INVALID/);
  assert.equal(reads,1,'oversized and malformed batches never reach SQL');
});
