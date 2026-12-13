const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const url = process.env.ADMIN_WORKSPACE_DATABASE_URL;

test('tournament preflight and atomic snapshots survive edits, archives, retries and failed starts', { skip: !url }, async t => {
  const db = new Client({ connectionString: url }); await db.connect(); t.after(() => db.end());
  assert.match((await db.query('SELECT current_database() AS name')).rows[0].name, /admin_verify|admin_test/);
  const category = 'event_' + randomUUID().slice(0, 8); const actor = randomUUID(); const other = randomUUID();
  await db.query('INSERT INTO users(id,username) VALUES($1,$2),($3,$4)', [actor, 'a'+actor, other, 'a'+other]);
  await db.query('INSERT INTO categories(category_key,name,tournament_only) VALUES($1,$1,true)', [category]);
  // A public copy from another run makes a private question ineligible.
  const questionText = index => 'Frozen question ' + category + ' ' + index;
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await db.query(`INSERT INTO questions(category,difficulty,question_text,options,correct_index,question_type,created_by)
    VALUES($1,'easy',$2,'["Alpha","Beta"]',0,'mcq',$3) RETURNING id`, [category, questionText(i), actor])).rows[0].id);
  const check = pool => db.query('SELECT tournament_content_readiness($1,$2::uuid[],2) AS data', [category,pool]);
  assert.equal((await check(null)).rows[0].data.ready, true);
  assert.equal((await check([ids[0]])).rows[0].data.ready, false);
  assert.equal((await check([ids[0],randomUUID()])).rows[0].data.ready, false);
  const event = (await db.query(`INSERT INTO tournaments(name,format,total_rounds,bracket_size,category,question_count,registration_start,registration_end,tournament_start,created_by,overtime_enabled)
    VALUES('Snapshot verification','single_elimination',3,8,$1,2,now()+interval '1 hour',now()+interval '2 hours',now()+interval '3 hours',$2,false) RETURNING id`, [category,actor])).rows[0].id;
  await assert.rejects(db.query('UPDATE categories SET is_active=false WHERE category_key=$1',[category]), /TOURNAMENT_BANK_RESERVED/);
  const entrants = [];
  for (const [index,user] of [actor,other].entries()) entrants.push((await db.query(`INSERT INTO tournament_participants(tournament_id,user_id,mmr_at_registration,seed_number) VALUES($1,$2,1000,$3) RETURNING id`, [event,user,index+1])).rows[0].id);
  const seeds = entrants.map((id,i)=>({id,seed_number:i+1}));
  const plan = [{round_number:1,match_number:1,bracket_type:'winners',player1_participant_id:entrants[0],player2_participant_id:entrants[1],status:'ready',best_of:1}];
  const policy = {enabled:false,botMmr:1234};
  await assert.rejects(db.query('SELECT initialize_tournament_bracket($1,$2,$3,$4)', [event,JSON.stringify(seeds),'[]',policy]), /Invalid tournament bracket plan/);
  assert.equal((await db.query('SELECT frozen_bot_policy FROM tournaments WHERE id=$1',[event])).rows[0].frozen_bot_policy, null);
  const start = () => db.query('SELECT initialize_tournament_bracket($1,$2,$3,$4) AS started', [event,JSON.stringify(seeds),JSON.stringify(plan),policy]);
  assert.equal((await start()).rows[0].started,true); assert.equal((await start()).rows[0].started,false);
  const frozen = (await db.query('SELECT content_frozen_at,frozen_bot_policy FROM tournaments WHERE id=$1',[event])).rows[0];
  assert.ok(frozen.content_frozen_at); assert.deepEqual(frozen.frozen_bot_policy,policy);
  assert.equal(Number((await db.query('SELECT count(*) n FROM tournament_question_snapshots WHERE tournament_id=$1',[event])).rows[0].n),3);
  await db.query("UPDATE questions SET question_text='Changed after start',is_active=false WHERE id=$1",[ids[0]]);
  await assert.rejects(db.query('UPDATE categories SET is_active=false WHERE category_key=$1',[category]), /TOURNAMENT_BANK_RESERVED/);
  const snapshot = (await db.query('SELECT (jsonb_populate_record(NULL::questions,content)).* FROM tournament_question_snapshots WHERE tournament_id=$1 AND question_id=$2',[event,ids[0]])).rows[0];
  assert.equal(snapshot.question_text,questionText(0)); assert.equal(snapshot.is_active,true);
  await assert.rejects(db.query('UPDATE tournaments SET question_count=3 WHERE id=$1',[event]),/fixed after it starts/);
  await db.query("UPDATE tournaments SET status='paused' WHERE id=$1",[event]);
  await db.query("UPDATE tournaments SET name='Paused title',allow_spectators=false WHERE id=$1",[event]);
  await db.query("UPDATE tournaments SET status='in_progress' WHERE id=$1",[event]);
  // A private topic remains reserved through pauses and may be archived once the event closes.
  await db.query("UPDATE tournaments SET status='cancelled' WHERE id=$1",[event]);
  await db.query('UPDATE categories SET is_active=false WHERE category_key=$1',[category]);
  assert.equal(Number((await db.query('SELECT count(*) n FROM tournament_question_snapshots WHERE tournament_id=$1',[event])).rows[0].n),3);
});
