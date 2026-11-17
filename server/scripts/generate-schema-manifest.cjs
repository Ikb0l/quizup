const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const {migrationFiles}=require('./migration-library.cjs');
const version=require('../package.json').version;
let revision=process.env.BUILD_REVISION || 'unknown';
if(revision==='unknown') { try { revision=execFileSync('git',['describe','--always','--dirty'],{cwd:path.join(__dirname,'../..'),encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim(); } catch {} }
const migrations=migrationFiles(path.join(__dirname,'../migrations')).map(({name,checksum})=>({name,checksum}));
const runtimeDefaults=fs.readFileSync(path.join(__dirname,'../seeds/runtime-control-defaults.sql'),'utf8');
fs.writeFileSync(path.join(__dirname,'../src/main/schema-manifest.generated.ts'),
  '// Generated from this release by scripts/generate-schema-manifest.cjs.\n'+
  `export var APPLICATION_VERSION = ${JSON.stringify(version+'+'+revision)};\n`+
  `export var RUNTIME_CONTROL_DEFAULT_SQL = ${JSON.stringify(runtimeDefaults)};\n`+
  `export var REQUIRED_MIGRATIONS: { name: string; checksum: string }[] = ${JSON.stringify(migrations,null,2)};\n`);
