// Unmounted adapter for the a05 user model. The HTTP boundary must also apply
// independent network limits and avoid revealing account existence.
function createCustomerPasskeyAccountAdapter({ User, limiter, createToken }) {
  if (!User || typeof limiter?.consume !== 'function' || typeof createToken !== 'function') {
    throw new TypeError('Customer passkey account dependencies required');
  }
  const versionOf = (user) => user?.sessionVersion == null ? 0
    : Number.isSafeInteger(user.sessionVersion) && user.sessionVersion >= 0 ? user.sessionVersion : null;
  const eligible = (user) => user && user.isActive !== false && user.isDeleted !== true &&
    user.isVerified === true && user.isPhoneVerified === true && !user.watchlistFlag?.flagged && versionOf(user) !== null;
  const select = '_id email firstName lastName fullName phoneNumber isActive isDeleted isVerified isPhoneVerified watchlistFlag sessionVersion';

  async function findEligibleAccount(identifier) {
    if (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 254) return null;
    const normalized = identifier.trim().toLowerCase();
    if (!await limiter.consume({ action: 'customer.passkey.login', subject: normalized })) return null;
    const user = await User.findOne({ email: normalized }).select(select).lean();
    return eligible(user) ? { accountId: String(user._id), sessionVersion: versionOf(user) } : null;
  }
  async function isEligible(accountId, sessionVersion) {
    if (typeof accountId !== 'string' || !accountId || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0) return false;
    const user = await User.findById(accountId).select(select).lean();
    return !!eligible(user) && versionOf(user) === sessionVersion;
  }
  async function issueSession(accountId, sessionVersion) {
    if (typeof accountId !== 'string' || !accountId || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0) return null;
    const user = await User.findById(accountId).select(select).lean();
    if (!eligible(user) || versionOf(user) !== sessionVersion) return null;
    return createToken(user);
  }
  return { findEligibleAccount, isEligible, issueSession };
}
module.exports = { createCustomerPasskeyAccountAdapter };
