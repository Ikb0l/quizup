const auditedMutations = new Set([
  'question_workspace', 'question_imports', 'create_question', 'update_question', 'delete_question', 'bulk_delete_questions', 'toggle_question', 'bulk_import_questions',
  'create_category', 'update_category', 'delete_category', 'reorder_categories',
  'create_rank_tier', 'update_rank_tier', 'delete_rank_tier', 'update_game_settings',
  'create_tournament', 'update_tournament', 'start_tournament', 'cancel_tournament', 'delete_tournament',
  'pause_tournament', 'resume_tournament', 'disqualify_participant', 'forfeit_participant',
  'update_participant_seed', 'shuffle_tournament_seeds', 'repair_tournament_best_of',
  'tournament_qualification', 'replay_tournament_tiebreak', 'tournament_invitations',
  'ban_user', 'unban_user', 'update_user_mmr',
].map(name => `admin_${name}`));

export class AdminMutationIdentity {
  private pending = new Map<string, string>();

  prepare(userId: string, rpcId: string, payload: object = {}): { payload: object; key?: string } {
    if (!auditedMutations.has(rpcId) || 'operationId' in payload) return { payload };
    const key = JSON.stringify([userId, rpcId, payload]);
    let operationId = this.pending.get(key);
    if (!operationId) {
      operationId = crypto.randomUUID();
      this.pending.set(key, operationId);
    }
    return { payload: { ...payload, operationId }, key };
  }

  complete(key?: string): void {
    if (key) this.pending.delete(key);
  }

  clear(): void { this.pending.clear(); }
}
