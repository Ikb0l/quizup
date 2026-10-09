const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const url = process.env.MIGRATION_TEST_DATABASE_URL;

test('saved friend awards persist exact components for every speed/streak band, zero awards and retries', { skip: !url }, async t => {
  const target = new URL(url); assert.equal(target.hostname, '127.0.0.1'); assert.equal(target.pathname, '/runtime_ci');
  const db = new Client({ connectionString: url }); await db.connect();
  t.after(async () => { await db.query('ROLLBACK'); await db.end(); });
  await db.query('BEGIN');
  const id = randomUUID(), me = randomUUID(), other = randomUUID();
  await db.query(`INSERT INTO saved_challenges(id,creator_id,recipient_id,request_id,category_id,topic_name,creator_identity,recipient_identity,status,question_count,pacing,scoring_version,expires_at)
    VALUES($1,$2,$3,$4,'fixture','Fixture','{}','{}','draft',7,'{"timePerQuestionMs":15000,"revealDelayMs":5000}','quiz-speed-streak-v1',now()+interval '1 day')`, [id, me, other, randomUUID()]);
  await db.query(`INSERT INTO saved_challenge_questions(challenge_id,question_number,snapshot) VALUES($1,1,'{"correctIndex":0,"options":["A","B"]}')`, [id]);
  await db.query(`INSERT INTO saved_challenge_attempts(challenge_id,user_id,status,phase,question_number,answers_open_at,answer_deadline_at)
    VALUES($1,$2,'in_progress','answering',1,now(),now()+interval '15 seconds')`, [id, me]);
  const now = new Date('2026-10-06T12:00:00Z');
  for (const [time, streak, speed, bonus, wrong, timeout] of [[1200,0,50,0], [3000,1,50,10], [3001,2,35,25], [5000,3,35,40], [5001,4,20,60], [8001,6,10,60], [10001,7,0,60], [1200,4,0,0,true], [15000,4,0,0,false,true]]) {
    await db.query(`UPDATE saved_challenge_attempts SET phase='answering',score=450,streak=$3,answers='[]',correct_count=0,answers_open_at=$4 WHERE challenge_id=$1 AND user_id=$2`, [id, me, streak, new Date(now.getTime() - time)]);
    await db.query('SELECT record_saved_challenge_answer($1,$2,$3,$4,$5)', [id, me, timeout ? null : wrong ? 1 : 0, now, !!timeout]);
    const row = (await db.query('SELECT score,streak,answers FROM saved_challenge_attempts WHERE challenge_id=$1 AND user_id=$2', [id, me])).rows[0];
    const total = wrong || timeout ? 0 : 100 + speed + bonus;
    assert.deepEqual(row.answers[0].scoreBreakdown, { base: wrong || timeout ? 0 : 100, speed, streak: bonus, total });
    assert.equal(row.score, 450 + total); assert.equal(row.answers[0].scoreGained, total);
    assert.equal(row.streak, wrong || timeout ? 0 : streak + 1);
    await db.query('SELECT record_saved_challenge_answer($1,$2,$3,$4,$5)', [id, me, 0, now, false]);
    assert.deepEqual((await db.query('SELECT score,streak,answers FROM saved_challenge_attempts WHERE challenge_id=$1 AND user_id=$2', [id, me])).rows[0], row);
  }
});
