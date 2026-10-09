import { describe, expect, it } from 'vitest';
import { completeSeasonOperation, prepareSeasonOperation } from './operationIdentity';
describe('season operation identity', () => {
  it('reuses an uncertain request identity and renews after confirmed success', () => {
    const first = prepareSeasonOperation('operator', 'save', { expectedRevision: 7, rules: { a: 1, b: 2 } });
    const retry = prepareSeasonOperation('operator', 'save', { rules: { b: 2, a: 1 }, expectedRevision: 7 });
    expect(retry.payload.operationId).toBe(first.payload.operationId);
    expect(JSON.stringify(retry.payload)).toBe(JSON.stringify(first.payload));
    completeSeasonOperation(first.key);
    expect(prepareSeasonOperation('operator', 'save', { expectedRevision: 7, rules: { a: 1, b: 2 } }).payload.operationId).not.toBe(first.payload.operationId);
  });
  it('never shares an identity across actors, revisions, endpoints or changed content', () => {
    const request = { expectedRevision: 2, reason: 'Verified receipt' };
    const ids = [prepareSeasonOperation('a', 'retry', request), prepareSeasonOperation('b', 'retry', request), prepareSeasonOperation('a', 'correct', request), prepareSeasonOperation('a', 'retry', { ...request, expectedRevision: 3 }), prepareSeasonOperation('a', 'retry', { ...request, reason: 'Different evidence' })].map(r => r.payload.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    for (let i = 0; i < sessionStorage.length; i++) expect(sessionStorage.key(i)).not.toContain('Verified receipt');
  });
});
