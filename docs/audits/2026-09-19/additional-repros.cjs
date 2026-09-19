const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const root=require('node:path').resolve(__dirname,'../../..');
const logger={info(){},debug(){},warn(){},error(){}};
(async()=>{
 const results={};
 const {chatFixture}=require(root+'/server/tests/reliability/helpers/chat-fixture.cjs');
 const cleanup=[];
 const f=await chatFixture({after:fn=>cleanup.push(fn)},['058_direct_chat_organization.sql','059_direct_chat_expressions.sql']);
 try {
  await f.pool.query("INSERT INTO direct_chat_stickers(id,version,pack,asset_path,description_en,description_uz,keywords,width,height) VALUES('audit',1,'audit','/stickers/audit/audit.png','Audit','Audit','audit',32,32)");
  await f.pool.query("SELECT send_direct_message($1,$2,$3,'',NULL,'sticker','audit',1)",[f.me,f.peer,crypto.randomUUID()]);
  await f.pool.query(fs.readFileSync(root+'/server/migrations/055_direct_chat.sql','utf8'));
  let replayError;
  try{await f.pool.query(fs.readFileSync(root+'/server/migrations/056_direct_chat_message_actions.sql','utf8'));}catch(e){replayError=e;}
  assert.equal(replayError?.code,'23514');
  results.replayedMigrationWithSticker={code:replayError.code,message:replayError.message};
 }finally{for(const fn of cleanup)await fn();}
 const {dispatchNotificationCampaigns}=require(root+'/server/build/features/notification-campaigns.js');
 let campaignState='pending',attempts=0,cursor=null,errorCount=0;
 const nk={uuidv4:crypto.randomUUID,storageRead(){return[]},notificationSend(){},sqlQuery(sql,args=[]){
  if(sql.includes('INSERT INTO runtime_locks'))return[{owner:args[1]}];
  if(sql.includes('FROM notification_campaigns'))return campaignState==='completed'?[]:[{id:'campaign',campaign_type:'category_new',title:'New topic',body:'New',payload_json:{categoryId:'topic'},status:campaignState,cursor_user_id:cursor}];
  if(sql.includes('FROM users'))return[{id:'fixture-user'}];
  if(sql.includes('INSERT INTO notifications')){attempts++;throw new Error('injected transient notification insert failure');}
  return[];
 },sqlExec(sql,args=[]){if(sql.includes('cursor_user_id = $3')){campaignState=args[1];cursor=args[2];errorCount=args[5];}}};
 dispatchNotificationCampaigns(nk,logger);dispatchNotificationCampaigns(nk,logger);
 assert.equal(campaignState,'completed');assert.equal(attempts,1);assert.equal(errorCount,1);
 results.campaignSkipsFailedRecipient={state:campaignState,cursor,errorCount,insertAttemptsAcrossTwoSweeps:attempts};
 const {rpcConfirmStarsPayment,rpcCreateStarsInvoice}=require(root+'/server/build/features/telegram-stars.js');
 const constants=require(root+'/server/build/main/constants.js');constants.setTelegramBotToken('isolated-config-fixture');
 let calls=0;
 const invoiceNk={sqlQuery(sql){if(sql.includes('INSERT INTO donations'))return[{id:'invoice'}];return[];},httpRequest(){calls++;throw new Error('unexpected external call');}};
 assert.throws(()=>rpcCreateStarsInvoice({userId:'payer',env:{TELEGRAM_BOT_TOKEN:'isolated-config-fixture'}},logger,invoiceNk,JSON.stringify({stars:100})),/not configured/);
 assert.equal(calls,0);results.starsEnvOnlyConfiguration={configuredEnvIgnored:true,telegramCalls:0};
 let pages=[];
 const donation={user_id:'payer',amount_cents:100,currency:'XTR',payment_provider:'telegram_stars',payment_status:'pending',created_at:new Date().toISOString()};
 const paymentNk={uuidv4:crypto.randomUUID,storageRead(){return[{value:{telegramId:123}}]},sqlExec(){},sqlQuery(sql,args=[]){if(sql.includes('INSERT INTO runtime_locks'))return[{owner:args[1]}];if(sql.includes('config_value'))return[{config_value:'isolated-fixture'}];if(sql.includes('FROM donations'))return[donation];return[];},httpRequest(url,method,headers,body){const page=JSON.parse(body);pages.push(page.offset);return{code:200,body:JSON.stringify({ok:true,result:{transactions:page.offset===0?Array.from({length:100},(_,i)=>({id:'other-'+i,amount:50})): [{id:'paid',amount:100,date:Math.floor(Date.now()/1000),source:{type:'user',transaction_type:'invoice_payment',user:{id:123},invoice_payload:JSON.stringify({donation_id:'donation',user_id:'payer'})}}]}})}}};
 assert.throws(()=>rpcConfirmStarsPayment({userId:'payer'},logger,paymentNk,JSON.stringify({donationId:'donation'})),/No matching/);assert.deepEqual(pages,[0]);results.starsMissingLaterTransactionPage={matchingPaymentPage:100,pagesRequested:pages};
 console.log(JSON.stringify(results,null,2));
})().catch(e=>{console.error(e);process.exitCode=1});
