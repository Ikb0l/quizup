const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {Client}=require('pg');
const enabled=process.env.LIVE_RUNTIME_TESTS==='1';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Dedicated disposable database only. Starts its own pinned Nakama process and
// drives real JSON WebSockets. A temporary module adds storage and audit fixture
// RPCs to this isolated process; the production bundle is never modified.
test('live Nakama verifies queues, atomic storage, Unicode admin audit replay and tournament reconnect/surrender', {skip:!enabled,timeout:120000},async()=>{
  const uri=new URL(process.env.MIGRATION_TEST_DATABASE_URL);
  const db=new Client({connectionString:uri.toString()});await db.connect();
  const port=Number(process.env.LIVE_NAKAMA_PORT||17350),host=`http://127.0.0.1:${port}`;
  const prefix='ops_'+randomUUID().slice(0,8),parent=prefix+'_parent',topicA=prefix+'_a',topicB=prefix+'_b',tournamentTopic=prefix+'_tournament';
  const runtimeDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'nakama-runtime-smoke-'));
  const bundle=fs.readFileSync(path.resolve(__dirname,'../../build/index.js'),'utf8');
  fs.writeFileSync(path.join(runtimeDirectory,'index.js'),bundle.replace('var InitModule = function(ctx, logger, nk, initializer) {', 'var InitModule = function(ctx, logger, nk, initializer) {\n initializer.registerRpc("fixture_storage_atomic", fixtureStorageAtomic);\n initializer.registerRpc("fixture_admin_audit", fixtureAdminAudit);')+`
function fixtureAdminAudit(ctx,logger,nk,payload){
    var data=JSON.parse(payload);
    var audited=withAdminMutationAudit(nk,ctx.userId,123,'fixture_category_update',{operationId:data.operationId,reason:'Unicode runtime receipt test'});
    var rows=audited.sqlQuery('UPDATE categories SET name=$1 WHERE category_key=$2 RETURNING category_key,name',[data.name,data.category]);
    var readRows=audited.sqlQuery('SELECT name FROM categories WHERE category_key=$1',[data.category]);
    var storage=audited.storageRead([{collection:'player_data',key:'global_mmr',userId:ctx.userId}]);
    return JSON.stringify({rows:rows,readRows:readRows,mmr:storage[0].value.mmr,stableId:audited.uuidv4()});
}
function fixtureStorageAtomic(ctx,logger,nk,payload){
    var users=JSON.parse(payload).users;
    var writes=users.map(function(user){return {collection:'atomic_fixture',key:'pair',userId:user,value:{count:0},permissionRead:0,permissionWrite:0};});
    var initial=nk.storageWrite(writes);
    writes[0].version=initial[0].version;writes[0].value={count:1};
    writes[1].version='deliberate-conflict';writes[1].value={count:1};
    var rejected=false;try{nk.storageWrite(writes);}catch(error){rejected=true;}
    return JSON.stringify({rejected:rejected,rows:nk.storageRead(users.map(function(user){return {collection:'atomic_fixture',key:'pair',userId:user};}))});
}

`);
  const clients=[],users=[];let proc,output='',eventId,auditOperationId;
  const logPath=path.resolve(__dirname,'../../../logs/live-runtime-smoke.log');fs.mkdirSync(path.dirname(logPath),{recursive:true});
  async function request(endpoint,body,token) {
    const response=await fetch(host+endpoint,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',Authorization:token?'Bearer '+token:'Basic '+Buffer.from('fixture-key:').toString('base64')},body:body===undefined?undefined:JSON.stringify(body)});
    const result=await response.json();if(!response.ok)throw new Error(`${endpoint}: ${JSON.stringify(result)}`);return result;
  }
  async function rpc(token,name,payload={}) {const r=await request('/v2/rpc/'+name,JSON.stringify(payload),token);return JSON.parse(r.payload);}
  async function account() {
    const session=await request('/v2/account/authenticate/device?create=true',{id:randomUUID()});
    const user=JSON.parse(Buffer.from(session.token.split('.')[1],'base64url')).uid;users.push(user);
    await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write)
      VALUES('player_data','global_mmr',$1,$2::jsonb,'fixture',2,0)`,[user,JSON.stringify({mmr:1000,peakMmr:1000,gamesPlayed:0,wins:0,losses:0,draws:0,rd:350,volatility:0.06})]);
    await db.query(`INSERT INTO storage(collection,key,user_id,value,version,read,write)
      SELECT 'player_data',key,$1,'{}'::jsonb,'fixture',1,0
      FROM unnest(ARRAY['category_mmr','stats','recent_questions','telegram']) AS key`,[user]);
    return {token:session.token,user};
  }
  async function socket(session) {
    const ws=new WebSocket(`ws://127.0.0.1:${port}/ws?lang=en&status=true&token=${encodeURIComponent(session.token)}`);
    const packets=[];let sequence=0;
    ws.addEventListener('message',event=>packets.push(JSON.parse(event.data)));
    await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
    const client={ws,packets,async wait(predicate,timeout=15000){const deadline=Date.now()+timeout;while(Date.now()<deadline){const found=packets.find(predicate);if(found)return found;await sleep(25);}throw Error('WebSocket condition timed out: '+JSON.stringify(packets.slice(-4)));},async send(message){const cid=String(++sequence);ws.send(JSON.stringify({cid,...message}));const result=await client.wait(p=>p.cid===cid);if(result.error)throw Error(JSON.stringify(result.error));return result;}};
    clients.push(client);return client;
  }
  try {
    const parentId=(await db.query(`INSERT INTO categories(category_key,name,min_questions_required,questions_per_match) VALUES($1,'Runtime fixture',1,2) RETURNING id`,[parent])).rows[0].id;
    for(const topic of [topicA,topicB,tournamentTopic]) {
      const id=(await db.query(`INSERT INTO categories(category_key,name,parent_id,min_questions_required,questions_per_match,time_per_question,tournament_only) VALUES($1,'Runtime topic',$2,1,2,30,$3) RETURNING id`,[topic,parentId,topic===tournamentTopic])).rows[0].id;
      // New events reserve 3+5+7 overtime questions in addition to regulation.
      // The final has a separate private bank with no public content copies.
      await db.query(`INSERT INTO questions(category,category_id,difficulty,question_text,options,correct_index)
        SELECT $1::text,$2,'easy','Fixture '||$1::text||' question '||i,'["A","B","C","D"]'::jsonb,0 FROM generate_series(1,24)i`,[topic,id]);
    }
    proc=spawn(process.env.LIVE_NAKAMA_BINARY||'/tmp/nakama',['--name','ops-fixture','--database.address',`${decodeURIComponent(uri.username)}:${decodeURIComponent(uri.password)}@${uri.hostname}:${uri.port}${uri.pathname}`,
      '--runtime.path',runtimeDirectory,'--runtime.js_entrypoint','index.js','--socket.address','127.0.0.1','--socket.port',String(port),'--console.address','127.0.0.1','--console.port',String(port+1),
      '--socket.server_key','fixture-key','--runtime.http_key','fixture-http','--session.encryption_key','fixture-session-key','--session.refresh_encryption_key','fixture-refresh-key','--logger.level','INFO','--matchmaker.interval_sec','1','--matchmaker.rev_precision','true','--matchmaker.rev_threshold','0'],{cwd:runtimeDirectory,stdio:['ignore','pipe','pipe']});
    proc.stdout.on('data',data=>{output+=data;});proc.stderr.on('data',data=>{output+=data;});
    let started=false;
    for(let attempt=0;attempt<100;attempt++) {if(proc.exitCode!==null)throw Error('Nakama exited: '+output.slice(-4000));try{const r=await fetch(host+'/healthcheck');if(r.ok){started=true;break;}}catch{}await sleep(100);}
    assert.ok(started,'Nakama must finish startup and its schema readiness check');
    // A cancellation may overtake the HTTP begin request, including across a
    // solo startup. Exercise the real native storage CAS and separate ledger.
    const cancelledSession=await account(),cancelledSearch=randomUUID(),soloOperation=randomUUID();
    assert.equal((await rpc(cancelledSession.token,'cancel_matchmaking',{searchId:cancelledSearch})).cancelled,true);
    const solo=await rpc(cancelledSession.token,'start_practice_match',{parentCategory:parent,subcategories:[topicA],allInCategory:false,startupOperationId:soloOperation});
    assert.ok(solo.matchId);
    await assert.rejects(rpc(cancelledSession.token,'begin_matchmaking',{searchId:cancelledSearch,category:parent,subcategories:[topicA],allInCategory:false}),/was cancelled/);
    assert.equal((await rpc(cancelledSession.token,'get_matchmaking_status')).matchId,solo.matchId);
    assert.equal((await rpc(cancelledSession.token,'abandon_match_startup',{startupOperationId:soloOperation,matchId:solo.matchId})).abandoned,true);
    // Exercise both sides of the single/all/multiple ticket intersection.
    for(const [left,right] of [ [[topicA],null], [[topicA],[topicA,topicB]], [null,[topicB]] ]) {
      const sessions=await Promise.all([account(),account()]);const peers=await Promise.all(sessions.map(socket));
      // The release intentionally rejects legacy tickets. Exercise the same
      // server-owned search identity and generation as the current client.
      await assert.rejects(peers[0].send({matchmaker_add:{min_count:2,max_count:2,query:'*',string_properties:{category:parent},numeric_properties:{mmr:0,range:200}}}),/refresh the app/);
      const searches=await Promise.all(sessions.map((session,index)=>rpc(session.token,'begin_matchmaking',{
        searchId:randomUUID(),category:parent,subcategories:(index?right:left)||[],allInCategory:!(index?right:left),
      })));
      await Promise.all(peers.map((peer,index)=>peer.send({matchmaker_add:{min_count:2,max_count:2,query:'*',string_properties:{search_id:searches[index].searchId,search_protocol:'2'},numeric_properties:{search_generation:1}}})));
      const matched=await Promise.all(peers.map(peer=>peer.wait(p=>p.matchmaker_matched,25000)));
      assert.ok(matched[0].matchmaker_matched.match_id,'Must be an authoritative runtime, never relayed fallback');
      assert.equal(matched[0].matchmaker_matched.match_id,matched[1].matchmaker_matched.match_id);
      peers.forEach(peer=>peer.ws.close());
    }
    const sessions=await Promise.all([account(),account()]);const peers=await Promise.all(sessions.map(socket));
    const atomic=await rpc(sessions[0].token,'fixture_storage_atomic',{users:sessions.map(session=>session.user)});
    assert.equal(atomic.rejected,true);assert.equal(atomic.rows.length,2);
    atomic.rows.forEach(row=>assert.equal(row.value.count,0,'One participant CAS conflict must roll back the entire cross-user storage batch'));
    auditOperationId=randomUUID();
    const auditedName='O‘zbekiston — Привет 日本語 🌿';
    const auditPayload={operationId:auditOperationId,category:topicA,name:auditedName};
    const auditFirst=await rpc(sessions[0].token,'fixture_admin_audit',auditPayload);
    const auditRetry=await rpc(sessions[0].token,'fixture_admin_audit',auditPayload);
    assert.deepEqual(auditRetry,auditFirst,'An identical admin operation must replay its stable mutation result');
    assert.deepEqual(auditFirst.rows,[{category_key:topicA,name:auditedName}]);
    assert.deepEqual(auditFirst.readRows,[{name:auditedName}]);assert.equal(auditFirst.mmr,1000,'Inherited native storageRead must remain callable');
    const auditRows=(await db.query("SELECT old_value,new_value FROM admin_audit_log WHERE metadata->>'operationId'=$1",[auditOperationId])).rows;
    assert.equal(auditRows.length,1,'Mutation replay must create exactly one audit row');
    assert.equal(auditRows[0].old_value.name,'Runtime topic');assert.equal(auditRows[0].new_value.name,auditedName);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM admin_mutation_receipts WHERE operation_id=$1',[auditOperationId])).rows[0].count,1);
    const health=await rpc(sessions[0].token,'health_check');assert.equal(health.status,'healthy');assert.match(health.version,/\+/);
    eventId=randomUUID();const p1=randomUUID(),p2=randomUUID();
    await db.query(`INSERT INTO tournaments(id,name,format,bracket_size,category,question_count,time_per_question_ms,
      registration_start,registration_end,tournament_start,status,total_rounds,current_round,created_by,rewards,bot_policy)
      VALUES($1,'Live runtime fixture','single_elimination',8,$2,2,30000,NOW()-INTERVAL '2 hours',NOW()-INTERVAL '1 hour',NOW()-INTERVAL '30 minutes','registration',1,1,$3,'{}','{"enabled":false}')`,[eventId,tournamentTopic,sessions[0].user]);
    await db.query(`INSERT INTO tournament_participants(id,tournament_id,user_id,status,seed_number,mmr_at_registration) VALUES($1,$3,$4,'registered',1,1000),($2,$3,$5,'registered',2,1000)`,[p1,p2,eventId,sessions[0].user,sessions[1].user]);
    // The normal start transition freezes the private bank and rating policy.
    // Inserting an already-running row would skip that publication boundary.
    await db.query('SELECT initialize_tournament_bracket($1,$2::jsonb,$3::jsonb)',[eventId,
      JSON.stringify([{id:p1,seed_number:1},{id:p2,seed_number:2}]),
      JSON.stringify([{round_number:1,match_number:1,bracket_type:'winners',player1_participant_id:p1,player2_participant_id:p2,status:'ready',best_of:1}])]);
    const matchId=(await db.query('UPDATE tournament_matches SET ready_player1=true,ready_player2=true WHERE tournament_id=$1 RETURNING id',[eventId])).rows[0].id;
    assert.equal((await db.query('SELECT count(*)::int AS count FROM tournament_question_snapshots WHERE tournament_id=$1',[eventId])).rows[0].count,24);
    const startedMatch=await rpc(sessions[0].token,'start_tournament_match',{matchId});
    await Promise.all(peers.map(peer=>peer.send({match_join:{match_id:startedMatch.matchId}})));
    const questionPacket=await peers[1].wait(p=>Number(p.match_data?.op_code)===20,20000);
    const shownQuestion=JSON.parse(Buffer.from(questionPacket.match_data.data,'base64').toString()).question;
    await db.query(`UPDATE tournament_matches SET last_activity_at=NOW()-INTERVAL '2 minutes' WHERE id=$1`,[matchId]);
    const active=await rpc(sessions[0].token,'check_active_tournament_match');assert.equal(active.hasActiveMatch,true);assert.equal(active.nakamaMatchId,startedMatch.matchId);
    peers[0].ws.close();await sleep(250);
    const rejoined=await socket(sessions[0]);await rejoined.send({match_join:{match_id:startedMatch.matchId}});
    rejoined.ws.send(JSON.stringify({match_data_send:{match_id:startedMatch.matchId,op_code:14,data:Buffer.from('{}').toString('base64')}}));
    const ending=await peers[1].wait(p=>Number(p.match_data?.op_code)===30,15000);
    const result=JSON.parse(Buffer.from(ending.match_data.data,'base64').toString());assert.equal(result.winnerId,sessions[1].user);
    let match;
    for(let i=0;i<40;i++){match=(await db.query('SELECT status,series_game_count,winner_participant_id FROM tournament_matches WHERE id=$1',[matchId])).rows[0];if(match.status==='completed')break;await sleep(100);}
    assert.equal(match.status,'completed');assert.equal(match.series_game_count,1);assert.equal(match.winner_participant_id,p2);
    assert.equal((await db.query('SELECT SUM(matches_played)::int AS count FROM tournament_participants WHERE tournament_id=$1',[eventId])).rows[0].count,2);
    let histories=[];
    for(let i=0;i<40;i++){
      histories=(await db.query("SELECT value FROM storage WHERE collection='player_data' AND key=$1 AND user_id=ANY($2::uuid[])",['question_history:'+tournamentTopic,sessions.map(s=>s.user)])).rows;
      if(histories.length===2&&histories.every(r=>!r.value.pending&&r.value.items.length))break;
      await sleep(100);
    }
    assert.equal(histories.length,2,'Both participants must retain exposure after reconnect and surrender');
    histories.forEach(({value})=>{
      assert.equal(value.pending,undefined,'Completion clears this game reservation');
      assert.deepEqual(value.items.map(q=>q.id),[shownQuestion.id],'Unused regulation and overtime reserves must not become confirmed history');
      assert.match(value.items[0].key,/^[0-9a-f]{64}$/,'Frozen tournament content must retain its database identity');
    });
    const telemetry=(await db.query('SELECT diagnostics,question_keys FROM question_selection_events WHERE match_id=$1',[startedMatch.matchId])).rows;
    assert.equal(telemetry.length,1);assert.equal(telemetry[0].diagnostics.version,2);assert.equal(telemetry[0].question_keys.length,1);
    const analytics=(await db.query('SELECT shown,answered FROM question_revision_analytics WHERE question_id=$1',[shownQuestion.id])).rows;
    assert.equal(analytics.length,1);assert.equal(Number(analytics[0].shown),2);assert.equal(Number(analytics[0].answered),0);
  } catch(error) {error.message+='\nNakama log tail: '+output.slice(-5000);throw error;}
  finally {
    clients.forEach(client=>client.ws.close());
    if(proc&&proc.exitCode===null){proc.kill('SIGTERM');await Promise.race([new Promise(resolve=>proc.once('exit',resolve)),sleep(3000)]);if(proc.exitCode===null)proc.kill('SIGKILL');}
    fs.writeFileSync(logPath,output);
    fs.rmSync(runtimeDirectory,{recursive:true,force:true});
    if(auditOperationId){
      await db.query("DELETE FROM admin_audit_log WHERE metadata->>'operationId'=$1",[auditOperationId]);
      await db.query('DELETE FROM admin_mutation_receipts WHERE operation_id=$1',[auditOperationId]);
    }
    if(eventId)await db.query('DELETE FROM tournaments WHERE id=$1',[eventId]);
    await db.query('DELETE FROM question_revision_analytics_receipts WHERE match_id IN (SELECT match_id FROM question_selection_events WHERE category=ANY($1::text[]))',[[topicA,topicB,tournamentTopic]]);
    await db.query('DELETE FROM question_selection_events WHERE category=ANY($1::text[])',[[topicA,topicB,tournamentTopic]]);
    await db.query('DELETE FROM question_revision_analytics WHERE question_id IN (SELECT id FROM questions WHERE category=ANY($1::text[]))',[[topicA,topicB,tournamentTopic]]);
    await db.query('DELETE FROM questions WHERE category=ANY($1::text[])',[[topicA,topicB,tournamentTopic]]);
    await db.query('DELETE FROM categories WHERE category_key=ANY($1::text[])',[[parent,topicA,topicB,tournamentTopic]]);
    if(users.length)await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
    await db.end();
  }
});
