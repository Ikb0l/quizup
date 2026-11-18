// Local production-version rehearsal. Only touches the named isolated Docker network.
const { Client } = require('pg');
const { execFileSync } = require('node:child_process');
const { randomUUID, createHmac } = require('node:crypto');
const assert = require('node:assert/strict');
const network = 'quizup-n2-test';
function address(container) {
  const networks = JSON.parse(execFileSync('docker',['inspect','-f','{{json .NetworkSettings.Networks}}',container]));
  assert.deepEqual(Object.keys(networks),[network]);
  assert.equal(execFileSync('docker',['network','inspect','-f','{{.Internal}}',network]).toString().trim(),'true');
  return networks[network].IPAddress;
}
const base = 'http://' + address('quizup-n2-game') + ':7350';
const db = new Client({host:address('quizup-n2-db'),database:'nakama',user:'postgres',password:'n2-local-only'});
const size = Number(process.argv[2] || 8);
assert.ok([8,128].includes(size));
const event = randomUUID(), users = [], pairs = [], latencies = [], connections = [];
const receivedQuestions = new Set();
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
async function post(route,auth,body) {
  const response = await fetch(base+route,{method:'POST',headers:{authorization:auth,'content-type':'application/json'},
    body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  if (!response.ok) throw Error(route.split('?')[0]+' '+response.status+' '+(await response.text()).slice(0,200));
  return response.json();
}
async function login(name) {
  const start=performance.now(), id='quizzy_'+name, at=Math.floor(Date.now()/1000), end=at+120;
  const signature=createHmac('sha256','local-stage-synthetic-bridge-key-only').update('bk-bridge-v1\n'+JSON.stringify([id,name,at,end])).digest('hex');
  const session=await post('/v2/account/authenticate/custom?create=true','Basic '+Buffer.from('defaultkey:').toString('base64'),
    {id,vars:{bridgeToken:JSON.stringify({version:1,userId:id,displayName:name,issuedAt:at,expiresAt:end,signature})}});
  return {token:session.token,refresh:session.refresh_token,user:JSON.parse(Buffer.from(session.token.split('.')[1],'base64url')).uid,ms:performance.now()-start};
}
async function refreshSession(user) {
  const expiry = JSON.parse(Buffer.from(user.token.split('.')[1],'base64url')).exp;
  if (expiry * 1000 > Date.now() + 20000) return;
  const updated = await post('/v2/account/session/refresh','Basic '+Buffer.from('defaultkey:').toString('base64'),
    {token:user.refresh});
  user.token=updated.token;
  user.refresh=updated.refresh_token || user.refresh;
}
async function rpc(user,name,data) {
  await refreshSession(user);
  return JSON.parse((await post('/v2/rpc/'+name,'Bearer '+user.token,JSON.stringify(data))).payload || '{}');
}
async function join(user,match) {
  await refreshSession(user);
  const socket = new WebSocket(base.replace('http:','ws:')+'/ws?lang=en&status=true&token='+encodeURIComponent(user.token));
  connections.push(socket);
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Timed out joining match')),10000);
    socket.onopen=()=>socket.send(JSON.stringify({cid:'1',match_join:{match_id:match}}));
    socket.onerror=()=>{clearTimeout(timer);reject(Error('Game socket failed'));};
    socket.onmessage=e=>{const msg=JSON.parse(e.data); if (Number(msg.match_data?.op_code) === 20) receivedQuestions.add(match);
      if(msg.cid!=='1')return;
      clearTimeout(timer); if(msg.match?.match_id===match)resolve(socket);else reject(Error('Match join denied: '+JSON.stringify(msg.error)));};
  });
}
async function prepare() {
  await db.query("INSERT INTO categories(category_key,name,tournament_only,is_active) VALUES('n2rehearsal','Stage rehearsal',true,true) ON CONFLICT(category_key) DO NOTHING");
  const existing=(await db.query("SELECT count(*)::int n FROM questions WHERE category='n2rehearsal'")).rows[0].n;
  for (let start=existing+1; start<=18007; start+=500) await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index)
    SELECT 'n2rehearsal',CASE WHEN i%18=0 THEN 'hard' WHEN i%12=0 THEN 'easy' ELSE 'medium' END,
    'Rehearsal question '||i,'["A","B","C","D"]'::jsonb,0 FROM generate_series($1::int,$2::int) i`,[start,Math.min(18007,start+499)]);
  await db.query('BEGIN');
  await db.query("INSERT INTO tournaments(id,name,format,bracket_size,question_count,time_per_question_ms,registration_start,registration_end,tournament_start,status,created_by,total_rounds,category,overtime_enabled) VALUES($1,'Local start rehearsal','double_elimination',$2,10,10000,now()-interval '2 hours',now()-interval '1 hour',now(),'registration',$3,$4,'n2rehearsal',true)",[event,size,users[0].user,Math.log2(size)]);
  await db.query("INSERT INTO tournament_operations(tournament_id,enabled,policy,created_by) VALUES($1,true,tournament_operations_policy('{}'),$2)",[event,users[0].user]);
  await db.query("UPDATE tournaments SET current_round=1,status='in_progress' WHERE id=$1",[event]);
  assert.equal((await db.query('SELECT count(*)::int n FROM tournament_question_index WHERE tournament_id=$1',[event])).rows[0].n,18007);
  for(let i=0;i<size;i+=2) {
    const ids=[randomUUID(),randomUUID()], match=randomUUID();
    await db.query("INSERT INTO tournament_participants(id,tournament_id,user_id,seed_number,status,mmr_at_registration) VALUES($1,$3,$4,$6,'active',1000),($2,$3,$5,$7,'active',1000)",[...ids,event,users[i].user,users[i+1].user,i+1,i+2]);
    await db.query("INSERT INTO tournament_matches(id,tournament_id,round_number,match_number,bracket_type,player1_participant_id,player2_participant_id,status,best_of,ready_at,window_opens_at,window_closes_at) VALUES($1,$2,1,$3,'winners',$4,$5,'ready',1,now(),now()-interval '1 minute',now()+interval '2 hours')",[match,event,i/2+1,...ids]);
    pairs.push({match,users:users.slice(i,i+2)});
  }
  await db.query('UPDATE tournament_operations_heartbeat SET last_success_at=now(),last_seen_at=now() WHERE id');
  await db.query('COMMIT');
}
async function main() {
  await db.connect();
  for(let i=0;i<size;i+=8) users.push(...await Promise.all(Array.from({length:Math.min(8,size-i)},(_,j)=>login(event.slice(0,8)+'_'+(i+j)))));
  await prepare();
  const started=Date.now();
  for (let i=0;i<users.length;i+=16) await Promise.all(users.slice(i,i+16).map(u=>rpc(u,'get_current_tournament_action',{})));
  assert.equal((await db.query('SELECT count(*)::int n FROM tournament_question_reserves r JOIN tournament_matches m ON m.id=r.match_id WHERE m.tournament_id=$1',[event])).rows[0].n,0);
  const signin=async()=>latencies.push((await login(event.slice(0,8)+'_0')).ms);
  for (let i=0;i<pairs.length;i+=8) {
    await Promise.all([signin(),...pairs.slice(i,i+8).flatMap(p=>p.users.map(u=>rpc(u,'tournament_ready_check',{tournamentId:event,matchId:p.match,ready:true})))]);
  }
  // The player deliberately ignores the ready RPC response and rediscovers the live ID.
  const joined=new Set();
  while(Date.now()-started < 150000) {
    await signin();
    const games=(await db.query("SELECT id,nakama_match_id AS runtime FROM tournament_matches WHERE tournament_id=$1 AND status='in_progress' AND nakama_match_id NOT LIKE '__starting__:%' AND nakama_match_id IS NOT NULL",[event])).rows.filter(r=>!joined.has(r.id));
    for(const g of games) {
      const p=pairs.find(p=>p.match===g.id);
      const action=(await rpc(p.users[0],'get_current_tournament_action',{})).action;
      assert.equal(action.nakamaMatchId,g.runtime);
      const sockets=await Promise.all(p.users.map(u=>join(u,g.runtime)));
      if(!joined.size){sockets[0].close();await join(p.users[0],g.runtime);}
      joined.add(g.id);
    }
    if(joined.size===pairs.length)break;
    await post('/v2/rpc/_cron_tournament_noshow_check?http_key=n2-local-only','',JSON.stringify(''));
    await wait(10000);
  }
  assert.equal(joined.size,size/2);
  for (let i=0;i<40 && receivedQuestions.size < pairs.length;i++) await wait(500);
  assert.equal(receivedQuestions.size,pairs.length,'Every game delivers a question over its WebSocket');
  const {rows:[result]}=await db.query(`SELECT count(*)::int attempts,count(distinct match_id)::int matches,
    bool_and(cardinality(question_ids)=25 AND cardinality(question_ids)=(SELECT count(distinct id) FROM unnest(question_ids) id)) AS valid
    FROM tournament_question_reserves r JOIN tournament_matches m ON m.id=r.match_id WHERE m.tournament_id=$1`,[event]);
  assert.deepEqual(result,{attempts:size/2,matches:size/2,valid:true});
  const mix=(await db.query(`SELECT r.match_id, count(distinct i.difficulty)::int AS levels FROM tournament_question_reserves r
    JOIN tournament_matches m ON m.id=r.match_id CROSS JOIN LATERAL unnest(r.question_ids) q(id)
    JOIN tournament_question_index i ON i.tournament_id=m.tournament_id AND i.question_id=q.id
    WHERE m.tournament_id=$1 GROUP BY r.match_id`,[event])).rows;
  assert.ok(mix.every(m=>m.levels===3),'Every reserve includes each difficulty in the imbalanced bank');
  assert.equal((await db.query("SELECT count(*)::int n FROM tournament_matches WHERE tournament_id=$1 AND (operations_hold IS NOT NULL OR forfeit_reason IS NOT NULL)",[event])).rows[0].n,0);
  assert.equal((await db.query('SELECT held_reason FROM tournament_operations WHERE tournament_id=$1',[event])).rows[0].held_reason,null);
  latencies.sort((a,b)=>a-b);
  console.log(JSON.stringify({entrants:size,questions:18007,gamesDeliveringQuestions:receivedQuestions.size,...result,loginRequests:latencies.length,loginP95Ms:Math.round(latencies[Math.ceil(latencies.length*.95)-1]),elapsedSeconds:(Date.now()-started)/1000}));
  assert.ok(latencies[Math.ceil(latencies.length*.95)-1]<2000,'Staging login p95 exceeded 2 seconds');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(async()=>{
  connections.forEach(s=>s.close());await db.end();
});
