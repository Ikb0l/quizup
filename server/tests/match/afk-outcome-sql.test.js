const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createSeasonFixture } = require('../seasons/fixture.cjs');
const scenario = require('../seasons/scenario.cjs');
const { buildSeasonResultFacts } = require('../../build/main/seasons/matches.js');
const { buildProgressionSources } = require('../../build/main/progression/sources.js');
const { buildCompletedMatchArchive } = require('../../build/main/match-review.js');

test('AFK recovery retains evidence, archives both players, rewards the active player and settles season once',
  { skip: !process.env.SEASON_TEST_DATABASE_URL }, async () => {
  // Start before the receipt guard changes this upgrade test installs explicitly.
  const fixture = await createSeasonFixture(undefined, { through: 169 }), db = fixture.pool;
  const migration = name => db.query(fs.readFileSync(path.join(__dirname, '../../migrations', name), 'utf8'));
  try {
    await db.query(`CREATE TABLE player_match_archive(user_id uuid REFERENCES users ON DELETE CASCADE,match_id text,
      completed_at_ms bigint,category text,mode text,result text,summary jsonb,review jsonb,PRIMARY KEY(user_id,match_id));
      CREATE TABLE admin_audit_log(id uuid DEFAULT gen_random_uuid(),admin_id uuid,action_type text,target_type text,
      target_id text,old_value jsonb,new_value jsonb,metadata jsonb);`);
    for (const name of ['060_progression_catalogue_identity.sql','061_progression_accounting.sql',
      '062_progression_functions.sql','103_progression_cancellation_recovery.sql','170_ranked_preplay_cancellation.sql']) await migration(name);
    await db.query('UPDATE progression_control SET capture_enabled=true,apply_enabled=true,ui_enabled=true,cohort_percent=100');
    const f = await scenario.setup(db), admission = await scenario.admit(db, f);
    const [winner, loser] = f.users;
    const now = Date.now() + 1;
    const state = { phase:'ended', seasonContext:admission.context, matchId:admission.match, category:f.key,
      questionsAsked:7, revealedQuestionCount:7, completedAtMs:now, progressionCompletedAtMs:now,
      progressionContext:{epochId:'progression-v1',rulesVersion:'xp-v1',catalogueVersion:'identity-v1',startedAtMs:now-60000},
      progressionEligibility:{[winner]:true,[loser]:true},
      questions:Array.from({length:7},(_,i)=>({id:'q'+i,questionText:'Question '+i,options:['A','B'],correctIndex:0})),
      progressionQuestionFacts:Array.from({length:7},(_,i)=>({questionId:'q'+i,itemId:'afk-item'+i,topicId:f.topic,topicName:'Fixture',index:i})),
      players:{[winner]:{oderId:winner,username:'Winner',score:600,mmr:1000,answers:Array.from({length:7},(_,i)=>({questionIndex:i,answerIndex:0,correct:i<5}))},
        [loser]:{oderId:loser,username:'AFK',score:0,mmr:1000,answers:[]}},
      lastMatchEnd:{winnerId:winner,reason:'afk',mmrChanges:{}} };
    const facts = buildSeasonResultFacts(state, winner, 'afk');
    assert.equal(facts.reason, 'afk');assert.equal(facts.ordinaryReceiptRequired, true);
    // Simulate an already-accepted pre-fix intent; migration must not rewrite it.
    const oldFacts = {...facts,ordinaryReceiptRequired:false};
    await db.query('SELECT season_start_admission($1)',[admission.context.admissionId]);
    await db.query('SELECT accept_season_match_completion($1,$2,$3)',[admission.match,{state,request:{forcedWinnerId:winner,endReason:'afk'}},oldFacts]);
    const sourceId = (await db.query('SELECT id FROM season_result_sources WHERE match_id=$1',[admission.match])).rows[0].id;
    const sources = buildProgressionSources(state,state.lastMatchEnd,{sha256Hash:s=>crypto.createHash('sha256').update(s).digest('hex')});
    const archives = buildCompletedMatchArchive(state,now);
    const capture = () => db.query('SELECT capture_progression_sources($1,$2) result',[JSON.stringify(archives),JSON.stringify(sources)]);
    await assert.rejects(capture(),/INVALID_ELIGIBILITY/);
    assert.equal((await db.query('SELECT count(*)::int n FROM player_match_archive')).rows[0].n,0);

    await migration('174_afk_outcome_accounting.sql');
    assert.equal(await scenario.apply(db,sourceId),false,'old AFK facts still require ordinary MMR receipts');
    await scenario.receipts(db,f,{facts,a:{match_id:admission.match}});
    assert.equal(await scenario.apply(db,sourceId),true);
    await scenario.apply(db,sourceId);
    const ledger = (await db.query('SELECT rated,delta,qualified_credit FROM season_rating_ledger WHERE source_id=$1 ORDER BY delta',[sourceId])).rows;
    assert.deepEqual(ledger,[{rated:true,delta:-30,qualified_credit:false},{rated:true,delta:30,qualified_credit:false}]);
    const persisted = (await db.query('SELECT facts FROM season_result_sources WHERE id=$1',[sourceId])).rows[0].facts;
    assert.deepEqual(persisted,oldFacts,'raw accepted facts remain unchanged');

    const captured = (await capture()).rows[0].result;
    assert.equal(captured.length,2);assert.deepEqual((await capture()).rows[0].result,captured);
    for (const item of captured) {
      const receipt = (await db.query('SELECT apply_progression_source($1) result',[item.sourceId])).rows[0].result;
      assert.equal(receipt.overall.delta,item.userId===winner?68:0);
      const repeated = (await db.query('SELECT apply_progression_source($1) result',[item.sourceId])).rows[0].result;
      assert.equal(repeated.overall.delta,receipt.overall.delta);
    }
    const archived = (await db.query('SELECT result,summary FROM player_match_archive ORDER BY result')).rows;
    assert.deepEqual(archived.map(row=>row.result),['loss','win']);
    assert.ok(archived.every(row=>row.summary.reason==='afk'));
    assert.ok((await db.query('SELECT facts FROM progression_sources')).rows.every(row=>row.facts.reason==='afk'));
    assert.equal((await db.query('SELECT count(*)::int n FROM progression_sources')).rows[0].n,2);
  } finally { await fixture.close(); }
});
