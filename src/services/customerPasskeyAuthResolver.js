'use strict';

// Enrollment must bind to a verified session and fresh server-side account
// state, never to an email or account id supplied by the client.
function createCustomerPasskeyAuthResolver({ jwt, User, secret }) {
  if (!jwt || typeof jwt.verify !== 'function' || !User || typeof User.findById !== 'function' ||
      typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32) {
    throw new TypeError('Verified session dependencies required');
  }
  return async function resolveAuthentication(req) {
    const header = req?.headers?.authorization;
    if (typeof header !== 'string' || header.length > 8192 || !/^Bearer [A-Za-z0-9._-]+$/.test(header)) return null;
    try {
      const claims = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'] });
      if (!claims || claims.isGen !== true || claims.is_user !== true ||
          typeof claims.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(claims.id) ||
          !Number.isSafeInteger(claims.exp) ||
          !Number.isSafeInteger(claims.sessionVersion) || claims.sessionVersion < 0) return null;
      const user = await User.findById(claims.id).select(
        '_id email isActive isDeleted isVerified isPhoneVerified watchlistFlag sessionVersion'
      ).lean();
      const version = user?.sessionVersion == null ? 0 : user.sessionVersion;
      if (!user || String(user._id) !== claims.id || user.isActive === false || user.isDeleted === true ||
          user.isVerified !== true || user.isPhoneVerified !== true || user.watchlistFlag?.flagged ||
          !Number.isSafeInteger(version) || version < 0 || version !== claims.sessionVersion ||
          typeof user.email !== 'string' || !user.email.trim() || user.email.length > 254) return null;
      return { accountId: claims.id, sessionVersion: version, email: user.email.trim().toLowerCase() };
    } catch (_) {
      return null;
    }
  };
}

module.exports = { createCustomerPasskeyAuthResolver };
