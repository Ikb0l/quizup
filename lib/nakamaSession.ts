type SessionFields = {
  token: string;
  refresh_token: string;
  expires_at?: number;
  refresh_expires_at?: number;
  username?: string;
  user_id?: string;
  vars?: object;
};

function claims(token: string): { exp: number; usn?: string; uid?: string; vrs?: object } {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) throw new Error('Invalid session token');
  const binary = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
  const decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(binary, character => character.charCodeAt(0)),
  ));
  if (!decoded || typeof decoded.exp !== 'number' || !Number.isFinite(decoded.exp)) {
    throw new Error('Invalid session expiry');
  }
  return decoded;
}

// nakama-js 2.8.0 decodes JWT claims with base64.atob, which strips base64url
// characters and treats UTF-8 names as Latin-1. Its constructor, restore and
// refresh paths all call update, so correct that one boundary for both apps.
// This only reads metadata; the server still validates the ORIGINAL signed JWT.
export function installNakamaSessionDecoder(Session: { prototype: SessionFields & {
  update: (token: string, refreshToken: string) => void;
} }): void {
  Session.prototype.update = function (token: string, refreshToken: string): void {
    const access = claims(token);
    const refresh = refreshToken ? claims(refreshToken) : null;
    // Parse both before changing the session, so a bad refresh token is atomic.
    this.token = token;
    this.expires_at = Math.floor(access.exp);
    this.username = access.usn;
    this.user_id = access.uid;
    this.vars = access.vrs;
    if (refresh) {
      this.refresh_token = refreshToken;
      this.refresh_expires_at = Math.floor(refresh.exp);
    }
  };
}
