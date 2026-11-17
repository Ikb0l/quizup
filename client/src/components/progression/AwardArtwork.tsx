import { AwardSculpture } from './AwardSculpture';
import '../../styles/award-artwork.css';

const families = new Set(['first_completion', 'completed_sessions', 'correct_answers', 'learning_days', 'topic_breadth', 'human_wins', 'perfect_match', 'corrected_items', 'tournament_debut', 'tournament_champion']);

/** Shared sculpture for collections, profile pins, details and ceremonies. */
export function AwardArtwork({ family, tier = 1, compact = false, moving = true }: { family: string; tier?: number; compact?: boolean; moving?: boolean }) {
  const safeTier = Math.max(1, Math.min(4, Math.trunc(tier) || 1));
  const model = families.has(family) ? family : 'completed_sessions';
  return <span className={'award-art' + (compact ? ' award-art--compact' : '')} aria-hidden="true" data-family={family} data-tier={safeTier}>
    <AwardSculpture key={model + ':' + safeTier} family={model} tier={safeTier} compact={compact} moving={moving} />
  </span>;
}
