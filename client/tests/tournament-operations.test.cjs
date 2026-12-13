const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../../lib/tournamentOperations.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const shared = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../../server/src/shared/tournament-operations.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: shared });
const helpers = {};
vm.runInNewContext(compiled, { exports: helpers, Date, TextEncoder, require(id) {
  assert.equal(id, '../server/src/shared/tournament-operations'); return shared;
} });
const window = (extra = {}) => ({ id: 'round-one', bracketType: 'winners', roundNumber: 1, finalNumber: 0, wave: 1,
  opensAt: '2026-10-10T04:00:00Z', closesAt: '2026-10-10T06:00:00Z', checkinAt: '2026-10-10T03:30:00Z',
  heldReason: null, revision: 2, ...extra });

test('personal calendar and exported ICS use the individually rescheduled day', () => {
  const original = [window(), window({ id: 'round-two', roundNumber: 2, wave: 2 })];
  const match = { id: 'match-one', bracketType: 'winners', roundNumber: 1, matchNumber: 1, revision: 7,
    hold: null, admission: { opensAt: '2026-10-11T07:00:00Z', closesAt: '2026-10-11T09:00:00Z' } };
  const calendar = helpers.personalCalendarWindows(original, [match], 30);
  assert.equal(calendar[0].opensAt, match.admission.opensAt);
  assert.equal(calendar[0].checkinAt, '2026-10-11T06:30:00.000Z');
  assert.equal(calendar[0].revision, 9);
  assert.equal(calendar[0].id, original[0].id, 'calendar updates retain the stable event identity');
  assert.equal(calendar[1], original[1]);
  assert.equal(original[0].opensAt, '2026-10-10T04:00:00Z', 'the shared round plan is preserved');
  const ics = helpers.calendarText('event', 'Tournament', calendar);
  assert.match(ics, /DTSTART:20261011T070000Z/);
  assert.match(ics, /SEQUENCE:9/);
});

test('grand-final reset labels agree for match rows and calendar windows', () => {
  assert.equal(helpers.roundLabel({ bracketType: 'grand_final', roundNumber: 1, matchNumber: 2 }), 'Grand final reset');
  assert.equal(helpers.roundLabel({ bracketType: 'grand_final', roundNumber: 1, finalNumber: 2 }), 'Grand final reset');
  assert.equal(helpers.roundLabel({ bracketType: 'grand_final', roundNumber: 1, matchNumber: 1 }), 'Grand final');
});

test('calendar names cannot inject events and Unicode lines stay within the ICS byte limit', () => {
  const name = 'Ўзбекча турнир '.repeat(15) + '\nBEGIN:VEVENT;name,value';
  const text = helpers.calendarText('event', name, [window()]);
  const unfolded = text.replace(/\r\n /g, '');
  assert.equal((unfolded.match(/\r\nBEGIN:VEVENT/g) || []).length, 1);
  assert.ok(unfolded.includes('\\nBEGIN:VEVENT\\;name\\,value'));
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line, 'utf8') <= 75);
});

test('standings CSV escapes spreadsheet formulas, quotes and newlines', () => {
  const text = helpers.csvText([['=SUM(1,2)', ' +3', '@command', 'A "quoted" player', 'line\nnext']]);
  assert.equal(text, '\uFEFF"\'=SUM(1,2)","\' +3","\'@command","A ""quoted"" player","line\nnext"');
});

test('attendance opens before a pairing exists and uses the event-local opening day', () => {
  const event = { windows: [window()], matches: [], checkins: [], policy: { checkinMinutes: 30, timezone: 'America/New_York' } };
  const checkin = (serverNow, allowed = true) => helpers.dayCheckin({ ...event, serverNow }, allowed);
  assert.equal(checkin('2026-10-10T03:29:00Z').pendingCheckin, undefined);
  assert.equal(checkin('2026-10-10T03:30:00Z').pendingCheckin, '2026-10-10');
  assert.equal(checkin('2026-10-10T03:45:00Z', false).pendingCheckin, undefined);
  assert.equal(checkin('2026-10-10T04:00:00Z').pendingCheckin, '2026-10-10');
  event.checkins.push('2026-10-10');
  assert.equal(checkin('2026-10-10T04:01:00Z').checkedIn, true);
  assert.equal(checkin('2026-10-10T06:01:00Z').checkedIn, false);
});
