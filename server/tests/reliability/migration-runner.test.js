const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {Client}=require('pg');
const {migrate,migrationFiles}=require('../../scripts/migration-library.cjs');
const databaseUrl=process.env.MIGRATION_TEST_DATABASE_URL;
const digest=sql=>createHash('sha256').update(sql).digest('hex');
const file=(name,sql,concurrent=false)=>({name,sql,checksum:digest(sql),concurrent});

test('migration checksums are portable across LF and CRLF checkouts',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'migration-lines-'));
  try {
    fs.writeFileSync(path.join(dir,'001_test.sql'),'SELECT 1;\n'); const first=migrationFiles(dir)[0].checksum;
    fs.writeFileSync(path.join(dir,'001_test.sql'),'SELECT 1;\r\n'); assert.equal(migrationFiles(dir)[0].checksum,first);
  } finally { fs.rmSync(dir,{recursive:true}); }
});

test('PostgreSQL versioned migration boundaries', {skip:!databaseUrl},async t=>{
  async function fixture(fn) {
    const schema='migration_test_'+randomUUID().replaceAll('-','');
    const client=new Client({connectionString:databaseUrl});await client.connect();
    const second=new Client({connectionString:databaseUrl});await second.connect();
    await client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema},public`);
    await second.query(`SET search_path TO ${schema},public`);
    try {await fn(client,second);} finally {await client.query(`DROP SCHEMA ${schema} CASCADE`);await client.end();await second.end();}
  }
  await t.test('concurrent runners apply once, preserve rows on restart and reject changed checksums',()=>fixture(async(a,b)=>{
    const files=[file('001_test.sql',`CREATE TABLE migration_items(id integer PRIMARY KEY); INSERT INTO migration_items VALUES(1); SELECT pg_sleep(0.05);`)];
    const results=await Promise.all([migrate(a,files),migrate(b,files)]);
    assert.equal(results.reduce((sum,r)=>sum+r.applied,0),1);
    await a.query('INSERT INTO migration_items VALUES(2)');await migrate(a,files);
    assert.equal((await a.query('SELECT * FROM migration_items')).rowCount,2);
    await assert.rejects(migrate(a,[{...files[0],checksum:'changed'}]),/Checksum mismatch/);
  }));
  await t.test('DDL/data and receipt roll back together, including legacy transaction wrappers',()=>fixture(async a=>{
    const bad=file('001_test.sql',`BEGIN;\nCREATE TABLE migration_items(id integer);\nINSERT INTO migration_items VALUES(1);\nSELECT 1/0;\nCOMMIT;`);
    await assert.rejects(migrate(a,[bad]),/division by zero/);
    assert.equal((await a.query("SELECT to_regclass(current_schema()||'.migration_items') AS object")).rows[0].object,null);
    assert.equal((await a.query('SELECT status FROM app_schema_migrations')).rows[0].status,'failed');
  }));
  await t.test('concurrent index migration stays outside transactions and verifies readiness',()=>fixture(async a=>{
    const files=[file('001_test.sql','CREATE TABLE migration_items(id integer);'),
      file('051_index.sql','CREATE INDEX CONCURRENTLY IF NOT EXISTS test_items_index ON migration_items(id);',true)];
    await migrate(a,files);await migrate(a,files,{check:true});
    assert.equal((await a.query("SELECT indisvalid FROM pg_index WHERE indexrelid='test_items_index'::regclass")).rows[0].indisvalid,true);
    await a.query("UPDATE app_schema_migrations SET status='applying' WHERE name='051_index.sql'");
    await assert.rejects(migrate(a,files),/needs inspection/);
    await migrate(a,files,{retryNontransactional:'051_index.sql'});
  }));
  await t.test('populated untracked schemas require explicit verified baseline with unchanged schema and checksums',()=>fixture(async a=>{
    const files=[file('001_test.sql','CREATE TABLE migration_items(id integer); INSERT INTO migration_items VALUES(1);')];
    await a.query('CREATE TABLE migration_items(id integer);INSERT INTO migration_items VALUES(42)');
    await assert.rejects(migrate(a,files),/Refusing to replay/);
    const {baseline}=await migrate(a,files,{prepareBaseline:'001_test.sql'});
    await assert.rejects(migrate(a,files,{baseline}),/requires verifiedRelease/);
    baseline.verifiedRelease='test-release';baseline.verifiedBy='regression';baseline.evidence='Fixture was created from the exact release SQL, then populated.';
    await a.query('ALTER TABLE migration_items ADD COLUMN changed boolean');
    await assert.rejects(migrate(a,files,{baseline}),/Schema changed/);
    await a.query('ALTER TABLE migration_items DROP COLUMN changed');
    // Dropping a column can change the physical catalog; prepare fresh proof.
    const refreshed=(await migrate(a,files,{prepareBaseline:'001_test.sql'})).baseline;
    await migrate(a,files,{baseline:{...refreshed,verifiedRelease:baseline.verifiedRelease,verifiedBy:baseline.verifiedBy,evidence:baseline.evidence}});
    await migrate(a,files);assert.deepEqual((await a.query('SELECT * FROM migration_items')).rows,[{id:42}]);
  }));
  await t.test('real chat migration history preserves retained sticker messages on restart',()=>fixture(async a=>{
    await a.query(`CREATE TABLE users(id uuid PRIMARY KEY,username text,display_name text,avatar_url text,disable_time timestamptz);
      CREATE TABLE blocked_users(user_id uuid,blocked_user_id uuid,PRIMARY KEY(user_id,blocked_user_id));
      CREATE TABLE user_edge(source_id uuid,destination_id uuid,state integer,PRIMARY KEY(source_id,destination_id))`);
    const files=migrationFiles(path.join(__dirname,'../../migrations')).filter(f=>/^05[4-9]_/.test(f.name));
    await migrate(a,files);
    const me=randomUUID(),peer=randomUUID();
    await a.query(`INSERT INTO users(id,username) VALUES($1,'Fixture A'),($2,'Fixture B');`,[me,peer]);
    await a.query('INSERT INTO user_edge VALUES($1,$2,0),($2,$1,0)',[me,peer]);
    const message=(await a.query("SELECT send_direct_message($1,$2,$3,'',NULL,'sticker','fluent-books',1) AS result",[me,peer,randomUUID()])).rows[0].result.message;
    assert.equal(message.kind,'sticker');
    assert.equal((await migrate(a,files)).applied,0);
    const retained=(await a.query('SELECT body,kind,sticker_id FROM direct_messages WHERE id=$1',[message.id])).rows[0];
    assert.deepEqual(retained,{body:'',kind:'sticker',sticker_id:'fluent-books'});
  }));
});
