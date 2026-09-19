#!/usr/bin/env node
const fs=require('node:fs');
const path=require('node:path');
const {Client}=require('pg');
const {migrationFiles,migrate}=require('./migration-library.cjs');
async function main() {
  const args=process.argv.slice(2),options={log:console.log};
  let directory=process.env.MIGRATIONS_DIR || path.join(__dirname,'../migrations'),output;
  for(let i=0;i<args.length;i++) {
    const arg=args[i];
    if(arg==='--check') options.check=true;
    else if(arg==='--directory') directory=args[++i];
    else if(arg==='--prepare-baseline') options.prepareBaseline=args[++i];
    else if(arg==='--baseline-proof') options.baseline=JSON.parse(fs.readFileSync(args[++i],'utf8'));
    else if(arg==='--output') output=args[++i];
    else if(arg==='--retry-nontransactional') options.retryNontransactional=args[++i];
    else throw new Error(`Unknown option ${arg}`);
  }
  if(options.prepareBaseline&&!output) throw new Error('--prepare-baseline requires --output');
  const client=new Client(process.env.DATABASE_URL ? {connectionString:process.env.DATABASE_URL} : {
    host:process.env.DB_HOST || 'localhost',port:Number(process.env.DB_PORT || 5432),database:process.env.DB_NAME || process.env.POSTGRES_DB || 'nakama',
    user:process.env.DB_USER || process.env.POSTGRES_USER || 'postgres',password:process.env.DB_PASSWORD || process.env.PGPASSWORD || process.env.POSTGRES_PASSWORD,
  });
  await client.connect();
  try {
    const result=await migrate(client,migrationFiles(directory),options);
    if(result.baseline) { fs.writeFileSync(output,JSON.stringify(result.baseline,null,2)+'\n',{flag:'wx'}); console.log(`Baseline review report written to ${output}; no migrations were marked applied.`); }
    else console.log(JSON.stringify(result));
  } finally { await client.end(); }
}
if(require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
