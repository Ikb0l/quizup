const test = require('node:test');
const assert = require('node:assert/strict');
const {sendTournamentStartingReminders} = require('../../build/main/cron.js');
const {tournamentExperienceHelpers} = require('../../build/features/tournament-experience.js');
const logger = {debug(){},info(){},warn(){},error(){}};

test('near-start reminders run before hourly reminders and a slow send leaves later recipients for the next cycle',t=>{
  let now=1000; const sent=[],reads=[];
  t.mock.method(Date,'now',()=>now);
  t.mock.method(tournamentExperienceHelpers,'createTournamentNotification',(...args)=>{sent.push(args);now+=10000;});
  const nk={sqlQuery(sql,args){reads.push(args);assert.match(sql,/LIMIT 100/);return[{id:'event',user_id:'one',name:'Event'},{id:'event',user_id:'two',name:'Event'}];}};
  sendTournamentStartingReminders(nk,logger);
  assert.deepEqual(reads,[[0,15,'tournament_reminder_15m']]);
  assert.equal(sent.length,1);assert.equal(sent[0][3],'tournament_reminder_15m');
});
