export type ChallengeFriendResult =
  | { ok: true }
  | { ok: false; message: string; cooldown?: boolean };
