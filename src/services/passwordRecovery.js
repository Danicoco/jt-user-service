// Internal building block only: no public route should call this until distributed
// rate limiting, session revocation, email and client integration are complete.
const crypto = require('node:crypto');

function createPasswordRecovery({ User, limiter, secret, now = () => Date.now() }) {
  if (!User || typeof limiter?.consume !== 'function' || typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new TypeError('A user model, shared limiter and separate recovery secret are required');
  }
  const digest = (id, kind, value) => crypto.createHmac('sha256', secret).update(JSON.stringify([String(id), kind, value])).digest('hex');
  const active = (id) => ({ _id: id, isActive: { $ne: false }, isDeleted: { $ne: true } });

  async function issue(userId) {
    if (!(await limiter.consume({ subject: String(userId), action: 'recovery.issue' }))) return null;
    const code = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(now() + 10 * 60 * 1000);
    const result = await User.updateOne(active(userId), { $set: { recovery: {
      purpose: 'password', codeDigest: digest(userId, 'code', code), expiresAt, attempts: 0,
    } } });
    if (result.matchedCount !== 1) return null;
    return { code, expiresAt };
  }

  async function verify(userId, code) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
    if (!(await limiter.consume({ subject: String(userId), action: 'recovery.verify' }))) return null;
    const current = new Date(now());
    const valid = { ...active(userId), 'recovery.purpose': 'password', 'recovery.expiresAt': { $gt: current }, 'recovery.attempts': { $lt: 5 } };
    const grant = crypto.randomBytes(32).toString('base64url');
    const result = await User.updateOne({ ...valid, 'recovery.codeDigest': digest(userId, 'code', code) }, {
      $set: { 'recovery.grantDigest': digest(userId, 'grant', grant), 'recovery.grantExpiresAt': new Date(now() + 5 * 60 * 1000) },
      $unset: { 'recovery.codeDigest': '' },
    });
    if (result.modifiedCount === 1) return grant;
    await User.updateOne({ ...valid, 'recovery.codeDigest': { $exists: true } }, { $inc: { 'recovery.attempts': 1 } });
    return null;
  }

  async function complete(userId, grant, passwordHash) {
    if (typeof grant !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(grant) || typeof passwordHash !== 'string' || !passwordHash) return false;
    if (!(await limiter.consume({ subject: String(userId), action: 'recovery.complete' }))) return false;
    const result = await User.updateOne({ ...active(userId), 'recovery.purpose': 'password',
      'recovery.grantDigest': digest(userId, 'grant', grant), 'recovery.grantExpiresAt': { $gt: new Date(now()) },
    }, [
      { $set: { password: { $literal: passwordHash },
        sessionVersion: { $add: [{ $ifNull: ['$sessionVersion', 0] }, 1] } } },
      { $unset: ['recovery'] },
    ]);
    return result.modifiedCount === 1;
  }

  return { issue, verify, complete };
}

module.exports = { createPasswordRecovery };
