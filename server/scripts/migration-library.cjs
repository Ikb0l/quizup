const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const checksum = value => crypto.createHash('sha256').update(value).digest('hex');
function migrationFiles(directory) {
  const files = fs.readdirSync(directory).filter(name => /^\d+_[\w-]+\.sql$/.test(name)).sort();
  if (!files.length) throw new Error('No numbered SQL migrations found');
  return files.map(name => {
    const sql = fs.readFileSync(path.join(directory,name),'utf8').replace(/\r\n/g,'\n');
    return { name, checksum: checksum(sql), sql, concurrent: /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i.test(sql) };
  });
}
async function schemaFingerprint(client) {
  const result = await client.query(`SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull,
    pg_get_expr(d.adbin,d.adrelid) AS default_value
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum
    WHERE n.nspname=current_schema() AND c.relkind IN ('r','p') AND c.relname<>'app_schema_migrations'
    ORDER BY c.relname,a.attnum`);
  const constraints = await client.query(`SELECT c.relname,p.conname,pg_get_constraintdef(p.oid) AS definition
    FROM pg_constraint p JOIN pg_class c ON c.oid=p.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname=current_schema() AND c.relname<>'app_schema_migrations' ORDER BY c.relname,p.conname`);
  const functions = await client.query(`SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=current_schema() AND p.prokind='f'
    ORDER BY p.proname,arguments`);
  const indexes = await client.query(`SELECT t.relname,c.relname AS name,i.indisvalid,pg_get_indexdef(i.indexrelid) AS definition
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_class t ON t.oid=i.indrelid
    JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND t.relname<>'app_schema_migrations'
    ORDER BY t.relname,c.relname`);
  return checksum(JSON.stringify([result.rows,constraints.rows,functions.rows,indexes.rows]));
}
async function populatedApplication(client, files) {
  const names = [...new Set(files.flatMap(file => [...file.sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z_0-9]*)/gi)].map(m=>m[1])))];
  const found = await client.query(`SELECT tablename FROM pg_tables WHERE schemaname=current_schema() AND tablename=ANY($1::text[]) LIMIT 1`,[names]);
  return found.rowCount > 0;
}
async function migrate(client, files, options = {}) {
  const log=options.log || (()=>{});
  await client.query(`SELECT pg_advisory_lock(178974,71001)`);
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS app_schema_migrations(
      name text PRIMARY KEY,checksum text NOT NULL,status text NOT NULL CHECK(status IN ('applying','applied','baselined','failed')),
      transactional boolean NOT NULL,started_at timestamptz NOT NULL DEFAULT NOW(),applied_at timestamptz,
      baseline_evidence jsonb,last_error text)`);
    let ledger=(await client.query(`SELECT name,checksum,status,transactional FROM app_schema_migrations ORDER BY name`)).rows;
    const byName=new Map(files.map(file=>[file.name,file]));
    for(const row of ledger) {
      const file=byName.get(row.name);
      if(!file) throw new Error(`Recorded migration ${row.name} is missing from this release`);
      if(file.checksum!==row.checksum) throw new Error(`Checksum mismatch for ${row.name}; restore the original migration and use a new forward migration`);
    }
    if(options.prepareBaseline) {
      if(ledger.length) throw new Error('Baseline preparation requires an untracked database');
      const boundary=files.findIndex(file=>file.name===options.prepareBaseline);
      if(boundary<0) throw new Error('Baseline boundary must name an exact migration file');
      if(!await populatedApplication(client,files)) throw new Error('An empty application schema does not need a baseline');
      return { baseline: { schemaFingerprint:await schemaFingerprint(client),through:options.prepareBaseline,
        migrations:files.slice(0,boundary+1).map(({name,checksum})=>({name,checksum})),
        verifiedRelease:'',verifiedBy:'',evidence:'',
        instruction:'Fill verification fields only after checking deployment history and schema against the named release. This report does not infer applied migrations.' } };
    }
    if(options.baseline) {
      if(ledger.length) throw new Error('Baseline requires an empty migration ledger');
      const proof=options.baseline;
      if(!proof.verifiedRelease?.trim() || !proof.verifiedBy?.trim() || !proof.evidence?.trim()) throw new Error('Baseline requires verifiedRelease, verifiedBy and deployment/schema evidence');
      const boundary=files.findIndex(file=>file.name===proof.through);
      if(boundary<0 || JSON.stringify(proof.migrations)!==JSON.stringify(files.slice(0,boundary+1).map(({name,checksum})=>({name,checksum})))) throw new Error('Baseline migration/checksum list does not match this release');
      if(proof.schemaFingerprint!==await schemaFingerprint(client)) throw new Error('Schema changed since baseline preparation; review and prepare it again');
      await client.query('BEGIN');
      try {
        for(const file of files.slice(0,boundary+1)) await client.query(`INSERT INTO app_schema_migrations(name,checksum,status,transactional,applied_at,baseline_evidence) VALUES($1,$2,'baselined',$3,NOW(),$4::jsonb)`,[file.name,file.checksum,!file.concurrent,JSON.stringify(proof)]);
        await client.query('COMMIT');
      } catch(error) { await client.query('ROLLBACK'); throw error; }
      ledger=(await client.query(`SELECT name,checksum,status,transactional FROM app_schema_migrations ORDER BY name`)).rows;
      // Baseline is deliberately separate from applying new migrations.
      return { baselined:ledger.length };
    }
    if(!ledger.length && await populatedApplication(client,files)) throw new Error('Untracked application schema exists. Refusing to replay historical migrations. Prepare and verify an explicit baseline first; see docs/DATABASE-MIGRATIONS.md');
    const applied=new Map(ledger.map(row=>[row.name,row]));
    let count=0;
    for(const file of files) {
      const record=applied.get(file.name);
      if(record && ['applied','baselined'].includes(record.status)) continue;
      if(options.check) throw new Error(`Required migration ${file.name} is not applied`);
      if(file.concurrent && record && options.retryNontransactional!==file.name) throw new Error(`Nontransactional migration ${file.name} needs inspection; retry explicitly with --retry-nontransactional ${file.name}`);
      await client.query(`INSERT INTO app_schema_migrations(name,checksum,status,transactional) VALUES($1,$2,'applying',$3)
        ON CONFLICT(name) DO UPDATE SET status='applying',started_at=NOW(),last_error=NULL`,[file.name,file.checksum,!file.concurrent]);
      log(`Applying ${file.name}`);
      try {
        if(file.concurrent) {
          // Only a single CREATE INDEX is accepted outside a transaction. Other
          // future nontransactional operations need an explicit recovery design.
          const sql=file.sql.replace(/--[^\n]*/g,'').trim();
          const match=sql.match(/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\s+IF\s+NOT\s+EXISTS\s+([a-z_][a-z_0-9]*)\s+ON\s+[\s\S]+;\s*$/i);
          if(!match || sql.slice(0,-1).includes(';')) throw new Error('Unsupported nontransactional migration shape');
          const indexName=match[1];
          let index=(await client.query(`SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname=$1`,[indexName])).rows[0];
          if(index && !index.indisvalid && record) await client.query(`DROP INDEX CONCURRENTLY "${indexName}"`);
          await client.query(file.sql);
          index=(await client.query(`SELECT i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relname=$1`,[indexName])).rows[0];
          if(!index?.indisvalid) throw new Error('Concurrent migration did not produce a valid index');
          await client.query(`UPDATE app_schema_migrations SET status='applied',applied_at=NOW() WHERE name=$1`,[file.name]);
        } else {
          await client.query('BEGIN');
          // Legacy files wrap themselves in BEGIN/COMMIT; the runner owns that
          // boundary so its receipt shares the same commit as the migration.
          await client.query(file.sql.replace(/^\s*(?:BEGIN|COMMIT);\s*$/gm,''));
          await client.query(`UPDATE app_schema_migrations SET status='applied',applied_at=NOW() WHERE name=$1`,[file.name]);
          await client.query('COMMIT');
        }
        count++;
      } catch(error) {
        if(!file.concurrent) await client.query('ROLLBACK');
        await client.query(`UPDATE app_schema_migrations SET status='failed',last_error=$2 WHERE name=$1`,[file.name,String(error.message).slice(0,2000)]);
        throw new Error(`${file.name}: ${error.message}`);
      }
    }
    return { applied:count,verified:files.length };
  } finally { await client.query(`SELECT pg_advisory_unlock(178974,71001)`); }
}
module.exports={migrationFiles,schemaFingerprint,migrate};
