export function formatRankedResetStage(stage: string) {
  if (stage === 'drain_matches') return 'Drain active matches';
  if (stage === 'reset_players') return 'Reset player MMR';
  if (stage === 'project_players') return 'Rebuild global leaderboards';
  if (stage === 'wipe_ranked_history') return 'Clear ranked history';
  if (stage === 'clear_category_boards' || stage === 'clear_category_leaderboards') return 'Clear category leaderboards';
  if (stage === 'complete') return 'Completed';
  return 'Unknown stage';
}
