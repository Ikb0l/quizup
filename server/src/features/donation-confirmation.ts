import { RuntimeLeaseLock } from '../main/runtime-locks';

// Data-changing CTE: status and inbox entry commit together on one pooled connection.
// The provider/payment-id unique index also guards competing verified transactions.
export function confirmDonationAtomically(
  nk: nkruntime.Nakama, donationId: string, userId: string, paymentId: string | null,
  body: string, lock: RuntimeLeaseLock | null = null
): boolean {
  var result = nk.sqlQuery(`WITH confirmed AS (
    UPDATE donations SET payment_status = 'completed', completed_at = NOW(),
      payment_id = COALESCE($3::text, payment_id), badge_awarded_id = NULL, coins_bonus = 0
    WHERE id = $1 AND user_id = $2 AND (
      ($3::text IS NULL AND payment_status = 'pending'
        AND currency <> 'XTR' AND payment_provider IS DISTINCT FROM 'telegram_stars')
      OR ($3::text IS NOT NULL AND payment_status IN ('pending', 'processing')
        AND currency = 'XTR' AND payment_provider = 'telegram_stars'
        AND EXISTS (SELECT 1 FROM runtime_locks WHERE lock_key = $5 AND owner = $6 AND expires_at > NOW()))
    ) RETURNING id, user_id
  ), notified AS (
    INSERT INTO notifications (user_id, type, title, body)
    SELECT user_id, 'system', 'Thank you for your donation!', $4 FROM confirmed
    RETURNING id
  ) SELECT id FROM confirmed`,
    [donationId, userId, paymentId, body, lock ? lock.key : null, lock ? lock.owner : null]);
  return Array.isArray(result) && result.length === 1;
}
