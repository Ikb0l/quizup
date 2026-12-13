const test = require('node:test');
const assert = require('node:assert/strict');
const { rpcGetLeaderboard } = require('../../build/main/rpc-core');
const { buildLeaderboardId, extractCategoryKeyFromLeaderboardId } = require('../../build/main/constants');
const { refreshPlayerRatingLeaderboards } = require('../../build/main/mmr');
const config = require('../../build/main/config');

const logger = { warn(){}, error(){}, debug(){}, info(){} };
const record = (ownerId, score) => ({ ownerId, score });
function query(payload, response, friends = [], blocked = []) {
  const nk = {
    friendsList: () => ({ friends: friends.map(userId => ({state:0,user:{userId}})) }),
    usersGetId: () => [], storageRead: () => [],
    sqlQuery: sql => sql.includes('FROM blocked_users') ? blocked.map(other_id => ({other_id})) : [],
    leaderboardRecordsList: (id, ids) => response(id,ids),
  };
  return JSON.parse(rpcGetLeaderboard({userId:'self'}, logger, nk, JSON.stringify(payload)));
}

test('friends ranks exclude the global page, include the viewer, and deduplicate across batches', () => {
  for (const count of [0,1,102]) {
    const friends = Array.from({length:count}, (_,i) => 'friend'+i);
    const data = query({scope:'friends',limit:100}, (_,ids) => ({
      records:[record('stranger',3000),record('self',1234)],
      ownerRecords:ids.map(id=>record(id,id==='self'?1234:1100)),
    }),friends);
    assert.equal(data.total,count+1);
    assert.equal(data.userRank.rank,1);
    assert.equal(data.records.length,Math.min(count+1,100));
    assert.ok(!data.records.some(r=>r.ownerId==='stranger'));
  }
});

test('a missing rank count uses a complete page or reports an unknown total', () => {
  const response = {records:[record('self',1200),record('other',1150)],rankCount:0};
  assert.equal(query({},()=>response).total,2);
  assert.equal(query({cursor:'page2'},()=>response).total,null);
  assert.equal(query({},()=>({...response,nextCursor:'more'})).total,null);
  assert.equal(query({},()=>({...response,rankCount:35,nextCursor:'more'})).total,35);
});

test('topic keys with period suffixes are distinct across creation, projection and reads', t => {
  t.mock.method(config,'isValidCategoryFromDb',()=>true);
  const ids = new Set();
  for(const topic of ['history','history_daily','history_weekly','history_monthly','category_history','history_daily_daily']) {
    const written = [];
    const nk={
      storageRead: requests => requests.map(r=>({...r,version:'1',value:{
        profile_overrides:{displayName:'Player name'}, telegram:{firstName:'Provider name'},
        global_mmr:{mmr:1200},category_mmr:{[topic]:{mmr:1300}}
      }[r.key]})),
      leaderboardRecordWrite: (id,owner,name)=>{assert.equal(name,'Player name');written.push(id);},
    };
    refreshPlayerRatingLeaderboards(nk,logger,'self',topic,{topic:true,global:false});
    for(const timeframe of ['all','daily','weekly','monthly']) {
      const id=buildLeaderboardId(topic,timeframe);
      assert.equal(extractCategoryKeyFromLeaderboardId(id),topic);
      assert.ok(!ids.has(id),id);
      ids.add(id);
      assert.ok(written.includes(id));
      const page=query({category:topic,timeframe},()=>({records:[]}));
      assert.equal(page.timeframe,timeframe);
      assert.equal(page.leaderboardId,id);
    }
  }
  assert.equal(buildLeaderboardId('history','daily'),'category_history_daily');
  assert.equal(buildLeaderboardId('history','all'),'category_history');
});

test('the board upgrade projects the correct long-key rating and preserves legacy period evidence',
  {skip:process.env.TOURNAMENT_SQL_TESTS!=='1' || !process.env.TOURNAMENT_TEST_DATABASE_URL},async()=>{
    const {Client} = require('pg');
    const {randomUUID} = require('node:crypto');
    const fs = require('node:fs');
    const path = require('node:path');
    const db = new Client({connectionString:process.env.TOURNAMENT_TEST_DATABASE_URL});
    const owner = randomUUID(), topic = 'fixture_' + owner.replaceAll('-',''), longer = topic + '_daily';
    const board = buildLeaderboardId(topic,'daily'), all = buildLeaderboardId(longer,'all');
    await db.connect();
    try {
      await db.query('BEGIN');
      await db.query('INSERT INTO users(id,username) VALUES ($1,$2)',[owner,topic]);
      await db.query('INSERT INTO categories(category_key,name) VALUES($1,$1),($2,$2)',[topic,longer]);
      await db.query("INSERT INTO storage(collection,key,user_id,value,version) VALUES ('player_data','category_mmr',$1,$2,'v1')",
        [owner,{[topic]:{mmr:1040},[longer]:{mmr:1290}}]);
      await db.query('INSERT INTO leaderboard(id) VALUES($1)',[board]);
      await db.query('INSERT INTO leaderboard_record(leaderboard_id,owner_id,score) VALUES($1,$2,1040)',[board,owner]);
      const sql=fs.readFileSync(path.join(__dirname,'../../migrations/206_topic_leaderboard_ids.sql'),'utf8');
      await db.query(sql);
      await db.query(sql);
      const rows=(await db.query('SELECT leaderboard_id,score::int,reset_schedule FROM leaderboard_record r JOIN leaderboard l ON l.id=r.leaderboard_id WHERE owner_id=$1 ORDER BY score',[owner])).rows;
      assert.deepEqual(rows,[{leaderboard_id:board,score:1040,reset_schedule:'0 0 * * *'},{leaderboard_id:all,score:1290,reset_schedule:null}]);
    }finally{await db.query('ROLLBACK');await db.end();}
});

test('friends ranks exclude blocked users while native edge cleanup is pending', () => {
  const data = query({ scope: 'friends' }, (_, ids) => {
    assert.ok(!ids.includes('blocked'));
    return { records: [record('blocked', 2000)], ownerRecords: ids.map(id => record(id, id === 'self' ? 1200 : 1100)) };
  }, ['blocked', 'friend'], ['blocked']);
  assert.deepEqual(data.records.map(row => row.ownerId), ['self', 'friend']);
  assert.equal(data.total, 2);
});
