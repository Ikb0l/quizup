// Identity used for authorization is written only after verified authentication.
// Display/profile metadata is intentionally not an authorization source.
export type VerifiedAuthProvider = 'telegram' | 'admin_token' | 'web' | 'bridge';

export function writeVerifiedAuthIdentity(
  nk: nkruntime.Nakama, userId: string, provider: VerifiedAuthProvider,
  customId: string, telegramId = 0
): void {
  // Native Nakama storage permits creating new objects regardless of their
  // requested write permission. Authorization provenance therefore lives in
  // a SQL table that no client storage endpoint can populate.
  nk.sqlExec(`INSERT INTO verified_auth_identities (user_id, provider, custom_id, telegram_id)
    VALUES ($1::uuid, $2, $3, $4::bigint)
    ON CONFLICT (user_id) DO UPDATE SET provider = EXCLUDED.provider,
      custom_id = EXCLUDED.custom_id, telegram_id = EXCLUDED.telegram_id, verified_at = NOW()`,
  [userId, provider, customId, telegramId]);
}

export function readVerifiedAdminTelegramId(nk: nkruntime.Nakama, userId: string): number {
  const rows = nk.sqlQuery(`SELECT provider, custom_id, telegram_id FROM verified_auth_identities
    WHERE user_id = $1::uuid`, [userId]) as unknown as Array<{ provider: string; custom_id: string; telegram_id: number | string }>;
  const identity = rows && rows[0];
  const id = identity && Number(identity.telegram_id);
  if (!identity
    || (identity.provider !== 'telegram' && identity.provider !== 'admin_token')
    || !Number.isSafeInteger(id) || id <= 0 || identity.custom_id !== 'telegram_' + id) {
    throw new Error('Verified admin identity required. Please sign in again.');
  }
  return id;
}

// App-owned identities and storage are changed through validated RPCs only.
// Disallow native endpoints that would bypass their verification and receipts.
export function beforeNativeIdentityMutation(): never {
  throw new Error('Account identity changes require a verified sign-in');
}

export function beforeNativeStorageMutation(): never {
  throw new Error('Application data changes require an authorized app operation');
}
