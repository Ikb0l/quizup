#!/usr/bin/env node
// Reproducible CPU/coverage benchmark. No network, database or application writes.
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { selectFairQuestions, normalizeSelectionPolicy } = require('../build/main/question-selection.js');
const { selectQuestionsFromList, randomizeOptionsForQuestion } = require('../build/main/match-helpers.js');
const logger = { debug() {}, info() {}, warn() {}, error() {} };
let seed = 90417;
Math.random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const bank = n => Array.from({ length: n }, (_, i) => ({ id: `q${i}`, selectionKey: `content-${i}`, revision: 1,
  questionText: `Question ${i}`, options: ['A','B','C','D'], correctIndex: i % 4, difficulty: ['easy','medium','hard'][i % 3] }));
const policy = normalizeSelectionPolicy({});
const context = () => ({ policy, history: { players: {}, degraded: false } });
function measure(name, run) {
  for (let i = 0; i < 100; i++) run();
  const samples = [];
  for (let i = 0; i < 1500; i++) { const start = performance.now(); run(); samples.push(performance.now() - start); }
  samples.sort((a,b) => a-b);
  return { name, iterations: samples.length, p50Ms: +samples[750].toFixed(3), p95Ms: +samples[1425].toFixed(3), p99Ms: +samples[1485].toFixed(3) };
}
const old = bank(1000), typical = bank(2000), large = bank(10000);
const cpu = [measure('legacy: 1000 candidates, 30 selected', () => selectQuestionsFromList('topic',old,{},logger,[],30,false)),
  measure('fair: 2000 candidates, 30 selected', () => selectFairQuestions(typical,30,{},context())),
  measure('fair: 10000 candidates, 30 selected', () => selectFairQuestions(large,30,{},context()))];
const histories = { a: [], b: [] }, used = new Set(), positions = [0,0,0,0];
let repeatSelections = 0;
for (let game = 0; game < 1000; game++) {
  const ctx = { policy, history: { players: histories, degraded: false } };
  const selected = selectFairQuestions(typical,15,{},ctx);
  assert.equal(new Set(selected.map(q => q.selectionKey)).size,15);
  assert.deepEqual(ctx.diagnostics.actual,[4,7,4]);
  repeatSelections += ctx.diagnostics.repeated;
  selected.forEach(q => { used.add(q.id); positions[randomizeOptionsForQuestion(q).correctIndex]++; });
  const items = selected.map(q => ({ id:q.id,key:q.selectionKey,at:game+1 }));
  for (const id of ['a','b']) histories[id] = items.concat(histories[id]).slice(0,150);
}
assert.equal(repeatSelections,0); assert.ok(used.size>1900);
positions.forEach(count => assert.ok(count>3000 && count<4500));
console.log(JSON.stringify({ scope:'Seeded Node selection CPU and coverage; excludes database and network costs',cpu,
  simulation:{matches:1000,questionsPerMatch:15,bank:2000,recentHistoryPerPlayer:150,
    repeatedWithinHistory:repeatSelections,uniqueQuestionsUsed:used.size,correctAnswerPositions:positions} },null,2));
