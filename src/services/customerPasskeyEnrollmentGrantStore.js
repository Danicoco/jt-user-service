const crypto = require('node:crypto');

// The grant itself is a secret; only its digest is stored. Callers must derive
// the account and version from verified authentication, never from a request body.
function createCustomerPasskeyEnrollmentGrantStore({ Grant, now = () => Date.now() }) {
  if (!Grant) throw new TypeError('Enrollment grant collection required');
  const validAuth = (auth) => typeof auth?.accountId === 'string' && auth.accountId.length > 0 &&
    Number.isSafeInteger(auth.sessionVersion) && auth.sessionVersion >= 0;
  const validHandle = (handle) => typeof handle === 'string' && /^[A-Za-z0-9_-]{43}$/.test(handle);
  const digest = (handle) => crypto.createHash('sha256').update(handle).digest('hex');
  const filter = (handle, auth) => ({ _id: digest(handle), accountId: auth.accountId,
    sessionVersion: auth.sessionVersion, expiresAt: { $gt: new Date(now()) } });
  async function issue(auth) {
    if (!validAuth(auth)) throw new TypeError('Invalid authenticated account');
    const handle = crypto.randomBytes(32).toString('base64url');
    await Grant.create({ _id: digest(handle), accountId: auth.accountId,
      sessionVersion: auth.sessionVersion, expiresAt: new Date(now() + 120000) });
    return handle;
  }
  async function find(handle, auth) {
    if (!validHandle(handle) || !validAuth(auth)) return null;
    return Grant.findOne(filter(handle, auth)).lean();
  }
  async function consume(handle, auth) {
    if (!validHandle(handle) || !validAuth(auth)) return null;
    return Grant.findOneAndDelete(filter(handle, auth)).lean();
  }
  return { issue, find, consume };
}
module.exports = { createCustomerPasskeyEnrollmentGrantStore };
