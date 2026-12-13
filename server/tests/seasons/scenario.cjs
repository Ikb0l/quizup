const {randomUUID}=require('node:crypto');const {createDefaultSeasonRules}=require('../../build/shared/seasons.js');const assert=require('node:assert/strict');
async function setup(pool,patch={}){
 const users=Array.from({length:5},randomUUID),topic=randomUUID(),key='season_'+randomUUID().replaceAll('-','');
 for(let i=0;i<users.length;i++){await pool.query('INSERT INTO users(id,username) VALUES($1,$2)',[users[i],'fixture_'+users[i]]);await pool.query("INSERT INTO storage(collection,key,user_id,value,version) VALUES('player_data','global_mmr',$1,$2,'v1')",[users[i],{mmr:1000+i*100}]);}
 await pool.query('INSERT INTO categories(id,category_key,name) VALUES($1,$2,$2)',[topic,key]);await pool.query('INSERT INTO questions(category) SELECT $1 FROM generate_series(1,30)',[key]);
 await pool.query('UPDATE season_control SET admissions_enabled=true,application_enabled=true,grants_enabled=true,ui_enabled=true,publication_enabled=true,worker_heartbeat_at=now()');
 const rules={...createDefaultSeasonRules(),topics:[{id:topic,key,label:{en:'Fixture',uz:'Sinov'},revision:1}],...patch};
 rules.startsAtMs=Date.now()+60000;rules.endsAtMs=rules.startsAtMs+7*86400000;
 const sid=(await pool.query('SELECT season_save_draft($1,$2,NULL,0,$3,$4) id',[users[0],randomUUID(),rules,'save_'+randomUUID()])).rows[0].id;
 const validation=(await pool.query('SELECT season_validation($1,$2) v',[rules,sid])).rows[0].v;assert.equal(validation.valid,true,JSON.stringify(validation));
 const preview=randomUUID();await pool.query('INSERT INTO season_previews(id,season_id,revision,rules_hash,dependency_hash,document) VALUES($1,$2,1,$3,$4,$5)',[preview,sid,validation.rulesHash,validation.dependencyHash,{}]);
 await pool.query('SELECT season_publish($1,$2,$3,1,$4,$5)',[users[0],randomUUID(),sid,preview,'publish_'+randomUUID()]);
 // The fixture moves only the scheduler clock boundary; competitive rule JSON stays immutable.
 await pool.query("UPDATE seasons SET start_date=now()-interval '1 second' WHERE id=$1",[sid]);
 const activated=(await pool.query('SELECT season_activate($1) result',[sid])).rows[0].result;assert.equal(activated.active,true,JSON.stringify(activated));
 return {sid,users,topic,key,rules};
}
async function admit(pool,f,a=0,b=1,match=randomUUID()){
 const response=(await pool.query('SELECT season_admit($1,$2::uuid[],$3,$4,$5) result',[match,[f.users[a],f.users[b]],f.topic,'ranked',3600000])).rows[0].result;
 return {...response,match};
}
async function capture(pool,f,admission,{winner=f.users[0],reason='completed',started=true,answers=3,natural=true,required=true,completedAtMs}={}){
 if(started)await pool.query('SELECT season_start_admission($1)',[admission.context.admissionId]);
 const a=(await pool.query('SELECT * FROM season_match_admissions WHERE id=$1',[admission.context.admissionId])).rows[0];
 const facts={schemaVersion:1,seasonId:f.sid,admissionId:a.id,rulesHash:admission.context.rulesHash,matchId:admission.match,category:f.key,winnerId:winner,reason,completedAtMs:completedAtMs??Math.max(Date.now(),admission.context.admittedAtMs+1),playedQuestions:3,naturalCompletion:natural,ordinaryReceiptRequired:required,ratingSuppressed:false,players:[{userId:a.user_low,validAnswers:answers},{userId:a.user_high,validAnswers:answers}]};
 const input={state:{matchId:admission.match,seasonContext:admission.context},request:{}};
 await pool.query('SELECT accept_season_match_completion($1,$2,$3)',[admission.match,input,facts]);
 const source=(await pool.query('SELECT id FROM season_result_sources WHERE admission_id=$1',[a.id])).rows[0].id;
 return {source,facts,input,a};
}
async function receipts(pool,f,cap){for(const p of cap.facts.players){const opponent=cap.facts.players.find(x=>x.userId!==p.userId).userId;const result=cap.facts.winnerId===null?'draw':cap.facts.winnerId===p.userId?'win':'loss';await pool.query("INSERT INTO storage(collection,key,user_id,value,version) VALUES('effect_receipts',$1,$2,$3,'v1') ON CONFLICT DO NOTHING",['ranked:'+cap.a.match_id,p.userId,{result,opponentId:opponent,category:f.key,newMmr:9999}]);}}
const apply=async(pool,id)=>(await pool.query('SELECT season_apply_source($1) result',[id])).rows[0].result;
async function entries(pool,sid){return(await pool.query('SELECT * FROM season_entries WHERE season_id=$1 ORDER BY user_id',[sid])).rows;}
async function end(pool,sid){await pool.query("UPDATE seasons SET lifecycle='settling',end_date=now()-interval '1 millisecond' WHERE id=$1",[sid]);return(await pool.query('SELECT season_finalize($1) result',[sid])).rows[0].result;}

module.exports={setup,admit,capture,receipts,apply,entries,end};
