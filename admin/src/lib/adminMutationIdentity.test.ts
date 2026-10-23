import { describe, expect, it } from 'vitest';
import { AdminMutationIdentity } from './adminMutationIdentity';

describe('admin mutation retry identity', () => {
  it('reuses ambiguous retries, separates accounts and edits, and renews after success', () => {
    const identity = new AdminMutationIdentity();
    const first = identity.prepare('admin-a', 'admin_toggle_question', { questionId: 'q1' });
    expect(identity.prepare('admin-a', 'admin_toggle_question', { questionId: 'q1' })).toEqual(first);
    expect(identity.prepare('admin-b', 'admin_toggle_question', { questionId: 'q1' }).payload).not.toEqual(first.payload);
    expect(identity.prepare('admin-a', 'admin_toggle_question', { questionId: 'q2' }).payload).not.toEqual(first.payload);
    identity.complete(first.key);
    expect(identity.prepare('admin-a', 'admin_toggle_question', { questionId: 'q1' }).payload).not.toEqual(first.payload);
    const read = identity.prepare('admin-a', 'admin_list_questions', { page: 1 });
    expect(read).toEqual({ payload: { page: 1 } });
    identity.clear();
  });
});

it.each(['admin_tournament_qualification','admin_replay_tournament_tiebreak','admin_tournament_invitations'])('%s keeps the operation on an ambiguous retry',rpc=>{
  const identity=new AdminMutationIdentity();
  const first=identity.prepare('admin',rpc,{tournamentId:'event',action:'snapshot'});
  expect(first.payload).toHaveProperty('operationId');
  expect(identity.prepare('admin',rpc,{tournamentId:'event',action:'snapshot'})).toEqual(first);
  identity.complete(first.key);
  expect(identity.prepare('admin',rpc,{tournamentId:'event',action:'snapshot'})).not.toEqual(first);
});
