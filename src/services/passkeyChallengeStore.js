const crypto = require('node:crypto');

// Internal building block only: it does not issue sessions, perform WebAuthn
// verification, or authorize enrollment. The caller must supply a high-entropy,
// server-generated binding and enforce authentication and rate limits.
function createPasskeyChallengeStore({ Challenge, scope, now = () => Date.now() }) {
  if (!Challenge || !['customer', 'admin'].includes(scope)) throw new TypeError('Challenge collection and scope are required');
  const valid = ({ accountId, purpose, binding, sessionVersion } = {}) =>
    typeof accountId === 'string' && accountId.length > 0 &&
    ['register', 'authenticate'].includes(purpose) &&
    typeof binding === 'string' && binding.length >= 32 &&
    Number.isSafeInteger(sessionVersion) && sessionVersion >= 0;

  async function issue(context, challenge) {
    if (!context || !valid(context) || typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{32,512}$/.test(challenge)) {
      throw new TypeError('Invalid passkey challenge context');
    }
    const id = crypto.randomBytes(32).toString('base64url');
    const { accountId, purpose, binding, sessionVersion } = context;
    const bindingDigest = crypto.createHash('sha256').update(binding).digest('hex');
    await Challenge.create({ _id: id, scope, accountId, purpose, binding: bindingDigest, sessionVersion, challenge, expiresAt: new Date(now() + 120000) });
    return id;
  }

  async function consume(id, context) {
    if (!context || !valid(context) || typeof id !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(id)) return null;
    const { accountId, purpose, binding, sessionVersion } = context;
    const bindingDigest = crypto.createHash('sha256').update(binding).digest('hex');
    return Challenge.findOneAndDelete({ _id: id, scope, accountId, purpose, binding: bindingDigest, sessionVersion, expiresAt: { $gt: new Date(now()) } }).lean();
  }
  return { issue, consume };
}

module.exports = { createPasskeyChallengeStore };
