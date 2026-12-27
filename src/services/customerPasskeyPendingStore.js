const crypto = require('node:crypto');

// A pending handle grants no session. Store only a digest and consume it once.
function createCustomerPasskeyPendingStore({ Pending, now = () => Date.now() }) {
  if (!Pending) throw new TypeError('Pending collection required');
  const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
  async function issue(accountId, sessionVersion) {
    if (typeof accountId !== 'string' || !accountId || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0) {
      throw new TypeError('Invalid pending customer');
    }
    const handle = crypto.randomBytes(32).toString('base64url');
    await Pending.create({ _id: digest(handle), accountId, sessionVersion, expiresAt: new Date(now() + 120000) });
    return handle;
  }
  async function consume(handle) {
    if (typeof handle !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(handle)) return null;
    return Pending.findOneAndDelete({ _id: digest(handle), expiresAt: { $gt: new Date(now()) } }).lean();
  }
  return { issue, consume };
}
module.exports = { createCustomerPasskeyPendingStore };
