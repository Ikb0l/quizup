// Execute synchronous Nakama SQL against one real PostgreSQL connection without
// replacing lifecycle functions. Transactions keep integration fixtures isolated.
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
if (!isMainThread) {
  const { Client, types } = require('pg');
  // Nakama returns SQL timestamps as strings; preserve PostgreSQL microseconds
  // so compare-and-swap fences see exactly the value read from the database.
  types.setTypeParser(1184, value => value);
  types.setTypeParser(1114, value => value);
  const client = new Client({ connectionString: workerData.url });
  const ready = client.connect();
  parentPort.on('message', async ({ sql, params, shared }) => {
    const header = new Int32Array(shared, 0, 2);
    let response;
    try {
      await ready;
      const result = await client.query(sql, params);
      response = { rows: result.rows, rowCount: result.rowCount };
    } catch (error) { response = { error: error.message, code: error.code }; }
    let data = Buffer.from(JSON.stringify(response));
    if (data.length > shared.byteLength - 8) {
      data = Buffer.from(JSON.stringify({ error: 'PostgreSQL test response exceeds the 8 MiB bridge limit' }));
    }
    new Uint8Array(shared, 8, data.length).set(data);
    Atomics.store(header, 1, data.length);
    Atomics.store(header, 0, 1);
    Atomics.notify(header, 0);
  });
} else {
  const fs = require('node:fs');
  const ts = require('typescript');
  const crypto = require('node:crypto');
  function source(path) {
    if (!require.extensions['.ts']) require.extensions['.ts'] = (mod, filename) => {
      mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
        fileName: filename,
      }).outputText, filename);
    };
    return require(path);
  }
  function runtime(url) {
    const worker = new Worker(__filename, { workerData: { url } });
    // Calls are serialized by Atomics.wait. Reuse one bounded buffer rather
    // than retaining a cross-worker allocation for every database statement.
    const shared = new SharedArrayBuffer(8 * 1024 * 1024);
    const header = new Int32Array(shared, 0, 2);
    let timedOut = false;
    function query(sql, params = []) {
      if (timedOut) throw new Error('PostgreSQL runtime bridge is unavailable after a timeout');
      Atomics.store(header, 1, 0);
      Atomics.store(header, 0, 0);
      worker.postMessage({ sql, params, shared });
      if (Atomics.wait(header, 0, 0, 30000) === 'timed-out') {
        timedOut = true;
        throw new Error('PostgreSQL runtime bridge timed out');
      }
      const value = JSON.parse(Buffer.from(new Uint8Array(shared, 8, Atomics.load(header, 1))).toString());
      if (value.error) throw Object.assign(new Error(value.error), { code: value.code, sql });
      return value;
    }
    const messages = [];
    const nk = {
      sqlQuery: (sql, params) => query(sql, params).rows,
      sqlExec: (sql, params) => ({ rowsAffected: query(sql, params).rowCount }),
      uuidv4: crypto.randomUUID,
      sha256Hash: value => crypto.createHash('sha256').update(value).digest('hex'),
      storageRead: reads => reads.flatMap(r => query('SELECT value,version FROM storage WHERE collection=$1 AND key=$2 AND user_id=$3', [r.collection,r.key,r.userId]).rows.map(row => ({ ...r,...row }))),
      notificationsSend: notices => messages.push(...notices),
      notificationSend: (...notice) => messages.push(notice),
      matchGet: () => null,
      matchSignal: () => '',
      leaderboardRecordWrite() {},
    };
    const logs = [];
    const logger = Object.fromEntries(['info','debug','warn','error'].map(level => [level, message => logs.push({level,message})]));
    return { nk, logger, logs, messages, close: () => worker.terminate() };
  }
  module.exports = { source, runtime };
}
