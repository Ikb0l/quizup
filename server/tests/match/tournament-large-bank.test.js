const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTournamentQuestionPool } = require('../../build/main/tournament-question-pool.js');
const { normalizeSelectionPolicy } = require('../../build/main/question-selection.js');
const logger = { info() {}, warn() {}, error() {}, debug() {} };

function fixture(size = 12001) {
  const metadata = Array.from({ length: size }, (_, n) => ({ id: 'q' + n, category: 'private_bank',
    difficulty: ['easy','medium','hard'][n % 3], selectionKey: 'content' + n, familyKey: '' }));
  const image = { id: '11111111-1111-4111-8111-111111111111', width: 640, height: 480, alt: 'Road sign', essential: true };
  const reads = [];
  const nk = { sqlQuery(sql, params) {
    reads.push({ sql, params });
    if (sql.includes('tournament_start_candidates')) return metadata.slice(-45).filter(q => !params[2].includes(q.id));
    if (sql.includes('jsonb_populate_record') || sql.includes('SELECT * FROM questions')) {
      return params.at(-1).map(id => {
        const q = metadata.find(q => q.id === id);
        return { id, category:q.category, difficulty:q.difficulty, selection_key:q.selectionKey,
          question_text:'Which sign applies here?', options:'["First","Second"]', correct_index:0,
          question_type:'mcq', passage_text:'Preserved reading context.', image:JSON.stringify(image), revision:4 };
      });
    }
    return metadata;
  } };
  const input = { tournamentId:'event',matchId:'fixture',category:'private_bank',poolIds:[],frozen:true,operations:false,
    needed:30,excludedIds:[],recentIds:[],selection:{ policy:normalizeSelectionPolicy({version:2}),history:{players:{},degraded:false} } };
  return { metadata, image, reads, nk, input };
}

test('a 12,001-question frozen bank hydrates only regulation and overtime, preserving image and passage data', () => {
  const f = fixture();
  const selected = loadTournamentQuestionPool(f.nk,logger,f.input);
  assert.equal(selected.length,30);
  assert.equal(f.input.selection.diagnostics.candidates,12001);
  assert.equal(f.reads.length,2);
  assert.equal(f.reads[1].params[2].length,30);
  assert.ok(selected.every(q => q.questionType === 'mcq' && q.passageText === 'Preserved reading context.'));
  assert.deepEqual(selected[0].image,f.image);
  assert.equal(new Set(selected.map(q => q.id)).size,30);
});

test('large-bank selection preserves history fairness and replay exclusions before hydrating content', () => {
  const f = fixture();
  f.input.selection.history.players.player = f.metadata.slice(0,-35).map(q => ({ id:q.id,key:q.selectionKey,at:Date.now() }));
  f.input.excludedIds = f.metadata.slice(-5).map(q => q.id);
  const selected = loadTournamentQuestionPool(f.nk,logger,f.input);
  assert.ok(selected.every(q => Number(q.id.slice(1)) >= f.metadata.length-35 && Number(q.id.slice(1)) < f.metadata.length-5));
  assert.equal(f.input.selection.diagnostics.repeated,0);
});

test('operations restrict selection to fresh series content and fail closed on exhaustion', () => {
  const f = fixture(); f.input.operations=true;
  const selected = loadTournamentQuestionPool(f.nk,logger,f.input);
  assert.ok(selected.every(q => Number(q.id.slice(1)) >= f.metadata.length-45));
  f.input.excludedIds = f.metadata.slice(-20).map(q => q.id);
  assert.throws(() => loadTournamentQuestionPool(f.nk,logger,f.input),/Not enough unique/);
});

test('legacy custom pools keep every selected ID instead of truncating after 1,000', () => {
  const f = fixture(1201); f.input.frozen=false;f.input.poolIds=f.metadata.map(q => q.id);
  loadTournamentQuestionPool(f.nk,logger,f.input);
  assert.equal(f.reads[0].params[1].length,1201);
  assert.match(f.reads[0].sql,/ANY\(\$2::uuid\[\]\)/);
  assert.equal(f.reads[1].params[1].length,30);
});

test('retrying the same fenced attempt hydrates the saved reserve in order', () => {
  const f = fixture(32);
  f.input.operations = true;
  f.input.startToken = 'attempt';
  const ids = f.metadata.slice(1, 31).reverse().map(q => q.id);
  const hydrate = f.nk.sqlQuery.bind(f.nk);
  const seen = [];
  f.nk.sqlQuery = (sql, params) => {
    seen.push(sql);
    if (sql.includes('FROM tournament_question_reserves')) {
      assert.deepEqual(params, [f.input.matchId, 'attempt']);
      return [{ids: JSON.stringify(ids)}];
    }
    assert.match(sql, /jsonb_populate_record/);
    return hydrate(sql, params);
  };
  assert.deepEqual(loadTournamentQuestionPool(f.nk, logger, f.input).map(q => q.id), ids);
  assert.equal(seen.length, 2);
});
