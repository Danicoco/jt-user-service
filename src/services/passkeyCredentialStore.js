// Internal repository. Registration must only follow successful library
// verification and independent enrollment authorization. Revocation and
// session invalidation must be coordinated by the calling workflow.
function createPasskeyCredentialStore({ Credential, scope, now = () => Date.now(), queueEnrollmentNotice = false }) {
  if (!Credential || !['customer', 'admin'].includes(scope)) throw new TypeError('Credential collection and scope required');
  const validId = (s) => typeof s === 'string' && s.length > 0 && s.length <= 1024;
  const validCredentialId = (s) => validId(s) && /^[A-Za-z0-9_-]+$/.test(s);
  const validCounter = (n) => Number.isSafeInteger(n) && n >= 0;
  const validVersion = (version) => Number.isSafeInteger(version) && version >= 0;
  const active = (accountId, sessionVersion) => ({ scope, accountId, sessionVersion, revokedAt: null });
  const present = (row) => row && ({ id: row.credentialId, publicKey: Uint8Array.from(
    row.publicKey instanceof Uint8Array ? row.publicKey : row.publicKey.buffer),
    counter: row.counter, transports: row.transports || [] });

  async function register(accountId, credential, sessionVersion, notificationEmail) {
    if (!validId(accountId) || !validVersion(sessionVersion) || !validCredentialId(credential?.id) || !validCounter(credential?.counter) ||
        !(credential.publicKey instanceof Uint8Array) || credential.publicKey.length === 0 || credential.publicKey.length > 4096 ||
        (credential.transports != null && (!Array.isArray(credential.transports) || credential.transports.some((t) => !validId(t) || t.length > 32)))) {
      throw new TypeError('Invalid verified passkey credential');
    }
    if (queueEnrollmentNotice && (scope !== 'customer' || typeof notificationEmail !== 'string' ||
        notificationEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notificationEmail))) {
      throw new TypeError('Verified notification address required');
    }
    await Credential.create({ scope, accountId, sessionVersion, credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey), counter: credential.counter, transports: credential.transports || [],
      ...(queueEnrollmentNotice ? { enrollmentNotice: { state: 'pending', email: notificationEmail,
        attempts: 0, nextAttemptAt: new Date(now()) } } : {}) });
  }

  async function listActive(accountId, sessionVersion) {
    if (!validId(accountId) || !validVersion(sessionVersion)) return [];
    const rows = await Credential.find(active(accountId, sessionVersion)).lean();
    return rows.map(present);
  }

  async function hasActive(accountId, sessionVersion) {
    if (!validId(accountId) || !validVersion(sessionVersion)) return false;
    return Boolean(await Credential.exists(active(accountId, sessionVersion)));
  }

  async function findActive(accountId, id, sessionVersion) {
    if (!validId(accountId) || !validCredentialId(id) || !validVersion(sessionVersion)) return null;
    const row = await Credential.findOne({ ...active(accountId, sessionVersion), credentialId: id }).lean();
    return present(row);
  }

  async function compareAndSetCounter(accountId, id, previous, next, sessionVersion) {
    if (!validId(accountId) || !validCredentialId(id) || !validVersion(sessionVersion) || !validCounter(previous) || !validCounter(next) ||
        ((previous !== 0 || next !== 0) && next <= previous)) return false;
    const result = await Credential.updateOne({ ...active(accountId, sessionVersion), credentialId: id, counter: previous },
      { $set: { counter: next, lastUsedAt: new Date(now()) } });
    return result.matchedCount === 1;
  }

  async function revoke(accountId, id) {
    if (!validId(accountId) || !validCredentialId(id)) return false;
    const result = await Credential.updateOne({ scope, accountId, revokedAt: null, credentialId: id }, { $set: { revokedAt: new Date(now()) } });
    return result.modifiedCount === 1;
  }
  return { register, listActive, hasActive, findActive, compareAndSetCounter, revoke };
}
module.exports = { createPasskeyCredentialStore };
