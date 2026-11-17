const { createHmac } = require('node:crypto');

// A test-only host signing key, configured exclusively on loopback rehearsals.
const secret = 'isolated-competition-rehearsal-bridge-key';
function bridgeCredential(userId, displayName = 'Rehearsal player') {
  const issuedAt = Math.floor(Date.now() / 1000), expiresAt = issuedAt + 120;
  const message = 'bk-bridge-v1\n' + JSON.stringify([userId, displayName, issuedAt, expiresAt]);
  return JSON.stringify({ version: 1, userId, displayName, issuedAt, expiresAt,
    signature: createHmac('sha256', secret).update(message).digest('hex') });
}
module.exports = { secret, bridgeCredential };
