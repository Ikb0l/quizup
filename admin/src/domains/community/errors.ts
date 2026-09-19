import { getErrorMessage } from '../../lib/errors';
export function communityError(error: unknown) {
  const raw = getErrorMessage(error);
  if (raw.includes('COMMUNITY_PIN_LIMIT')) return 'This topic already has three pinned posts. Unpin one before pinning this post.';
  if (raw.includes('COMMUNITY_INVALID')) return 'The server rejected these values. Check the limits, target and expiry, then try again.';
  if (raw.includes('COMMUNITY_STALE')) return 'This record changed. Reload the latest version and review it before trying again.';
  if (raw.includes('COMMUNITY_REQUEST_CONFLICT')) return 'This request conflicts with an earlier operation. Reload the latest version.';
  if (raw.includes('COMMUNITY_RATE_LIMIT')) return 'Too many changes. Wait before retrying this operation.';
  if (raw.includes('COMMUNITY_UNAVAILABLE')) return 'This content is unavailable or you no longer have access.';
  return raw;
}
