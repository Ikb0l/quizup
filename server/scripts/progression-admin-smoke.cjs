#!/usr/bin/env node
// Explicit local-only smoke. Never changes progression flags or question content.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const assert = require('node:assert/strict');
const { Client: Database } = require('../node_modules/pg');
const { Client } = require('../../client/node_modules/@heroiclabs/nakama-js');
const root = path.resolve(__dirname, '../..');
if (!process.argv.includes('--run')) { console.log('Use --run with the dedicated beta stack at API 7360 / PostgreSQL 5443.'); process.exit(0); }
const env = Object.fromEntries(fs.readFileSync(path.join(root, 'logs/beta-local.env'), 'utf8').split(/\r?\n/).filter(line => /^[A-Z_][A-Z_0-9]*=/.test(line)).map(line => { const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1).replace(/^['"]|['"]$/g,'')]; }));
const draftId=randomUUID(); const requestId=randomUUID();
const db = new Database({ host: '127.0.0.1', port: 5443, user: 'postgres', database: 'nakama', password: env.POSTGRES_PASSWORD, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
(async () => {
  const schemas = await import(pathToFileURL(path.join(root,'admin/src/domains/progression/contracts.ts')).href);
  await db.connect();
  let actor;
  try {
    const table = await db.query("SELECT to_regclass('progression_release_drafts') AS name");
    assert.ok(table.rows[0].name, 'Install progression migrations on the isolated stack first');
    const client = new Client(env.NAKAMA_SERVER_KEY, '127.0.0.1', '7360', false, 10000);
    const telegramId=env.ADMIN_TELEGRAM_IDS.split(',')[0].trim();
    const session=await client.authenticateCustom('admin_token_'+telegramId,true,undefined,{adminToken:env.ADMIN_LOGIN_TOKEN,adminTelegramId:telegramId});
    actor=session.user_id;
    const rpc=async(name,payload)=>{const response=await client.rpc(session,name,payload);return typeof response.payload==='string'?JSON.parse(response.payload):response.payload;};
    const verified=await rpc('admin_verify_session',{});
    assert.equal(verified.valid,true); assert.ok(verified.adminInfo.capabilities.includes('progression.configure'));
    const overview=schemas.overviewSchema.parse(await rpc('admin_progression_overview',{}));
    const sources=schemas.sourcesSchema.parse(await rpc('admin_progression_sources',{status:'all',limit:5}));
    schemas.playerSchema.parse(await rpc('admin_progression_player',{userId:actor,limit:5}));
    const catalogue=structuredClone(overview.catalogue); catalogue.version='admin-smoke-'+randomUUID().slice(0,8);
    catalogue.rewards[0].name.uz='Oʻzbekcha oʻsish — ғолиб';
    const savePayload={id:draftId,name:'Admin smoke fixture',expectedRevision:0,catalogue,requestId};
    const saved=await rpc('admin_progression_draft_save',savePayload);
    assert.equal(saved.revision,1);assert.deepEqual(await rpc('admin_progression_draft_save',savePayload),saved);
    const after=schemas.overviewSchema.parse(await rpc('admin_progression_overview',{}));
    assert.equal(after.drafts.find(d=>d.id===draftId).catalogue.rewards[0].name.uz,catalogue.rewards[0].name.uz);
    const preview=schemas.previewSchema.parse(await rpc('admin_progression_preview',{kind:'release',catalogue,expectedRevision:after.control.revision,requestId:randomUUID(),reason:'Local catalogue preview regression'}));
    assert.equal(preview.valid,true);assert.ok(preview.examples.length>=4);
    assert.deepEqual((await rpc('admin_progression_overview',{})).control,after.control,'Read-only preview must not publish flags or a release');
    console.log(JSON.stringify({success:true,reads:['overview','sources','player'],draftRevision:saved.revision,utf8Preserved:true,previewExamples:preview.examples.length,sourceSampleCount:sources.items.length}));
  } finally {
    if(actor){
      await db.query('BEGIN');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text,631))',[draftId]);
      await db.query('DELETE FROM progression_release_drafts WHERE id=$1 AND updated_by=$2',[draftId,actor]);
      await db.query('DELETE FROM progression_admin_requests WHERE actor_id=$1 AND request_id=$2',[actor,requestId]);
      await db.query("DELETE FROM admin_audit_log WHERE admin_id=$1 AND target_type='progression_draft' AND target_id=$2",[actor,draftId]);
      await db.query('COMMIT');
    }
    await db.end();
  }
})().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
