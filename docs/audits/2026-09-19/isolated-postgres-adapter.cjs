if(process.env.QUIZUP_DISPOSABLE_AUDIT_DATABASE!=='1') throw new Error('This adapter requires an explicitly disposable quizup_audit database; read COMMANDS.md first');
// Audit-only environment adapter. Test queries/assertions are unchanged.
// Redirect hardcoded WSL Docker discovery and port 5433 to a disposable PG16 DB.
const cp = require('node:child_process');
const run = cp.execFileSync;
cp.execFileSync = function(file,args,options) {
  if (file !== 'docker') return run.apply(this,arguments);
  if (args[0] === 'inspect' && args[1] === 'beneficial-knowledge-wsl-postgres') {
    return JSON.stringify([{Config:{Env:['POSTGRES_DB=quizup_audit','POSTGRES_USER=audit_user','POSTGRES_PASSWORD=']}}]);
  }
  if(args[0]==='exec' && args[1]==='-i' && args[2]==='beneficial-knowledge-wsl-postgres' && args[3]==='sh' && args[4]==='-c' && args[5].startsWith('exec psql ')) {
    return run('/usr/bin/psql',['-h','127.0.0.1','-p','5443','-U','audit_user','-d','quizup_audit','-X','-qAt','-v','ON_ERROR_STOP=1'],options);
  }
  throw new Error('Audit adapter rejects unexpected Docker invocation');
};
const pg=require(require('node:path').resolve(__dirname,'../../../server/node_modules/pg'));
const fix=c=>c?.port===5433?{...c,host:'127.0.0.1',port:5443,user:'audit_user',database:'quizup_audit',password:''}:c;
const C=pg.Client,P=pg.Pool;
pg.Client=class extends C{constructor(c){super(fix(c));}};
pg.Pool=class extends P{constructor(c){super(fix(c));}};
