'use strict';

// Candidate assembly. The host must gate mounting on reviewed cross-service
// session enforcement, trusted proxy policy, notifications and RP ownership.
const { createSecurityAttemptLimiter } = require('./securityAttemptLimiter');
const { createPasskeyVerifier } = require('./passkeyVerifier');
const { createPasskeyChallengeStore } = require('./passkeyChallengeStore');
const { createPasskeyCredentialStore } = require('./passkeyCredentialStore');
const { createPasskeyRegistration } = require('./passkeyRegistration');
const { createPasskeyAuthentication } = require('./passkeyAuthentication');
const { createCustomerPasskeyAccountAdapter } = require('./customerPasskeyAccountAdapter');
const { createCustomerPasskeyEnrollmentGrantStore } = require('./customerPasskeyEnrollmentGrantStore');
const { createCustomerPasskeyPendingStore } = require('./customerPasskeyPendingStore');
const { createCustomerPasskeyEnrollment } = require('./customerPasskeyEnrollment');
const { createCustomerPasskeyLogin } = require('./customerPasskeyLogin');
const { createCustomerPasskeyHttp } = require('./customerPasskeyHttp');
const { createCustomerPasskeyEnrollmentHttp } = require('./customerPasskeyEnrollmentHttp');
const { createCustomerPasskeyAuthResolver } = require('./customerPasskeyAuthResolver');
const { customerSecurityNetworkSubject } = require('./customerSecurityNetworkSubject');

function createCustomerPasskeyRuntime({ env, library, jwt, bcrypt, User, Challenge,
  Credential, Grant, Pending, Attempt, checkWithLimit, createToken }) {
  const secret = env?.ACCOUNT_SECURITY_LIMITER_SECRET;
  const jwtSecret = require('../utils/customerJwt').passkeySessionSecret(env);
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32 ||
      typeof jwtSecret !== 'string' || Buffer.byteLength(jwtSecret) < 32 ||
      secret === jwtSecret || typeof checkWithLimit !== 'function' ||
      typeof bcrypt?.compare !== 'function' || typeof createToken !== 'function') {
    throw new TypeError('Passkey dependencies and independent secrets required');
  }
  const rpId = 'jamestown.ng';
  const accountLimiter = createSecurityAttemptLimiter({ Collection: Attempt, secret });
  const networkLimiter = createSecurityAttemptLimiter({ Collection: Attempt, secret, limit: 100 });
  const network = { consume: (req, action) => networkLimiter.consume({
    subject: customerSecurityNetworkSubject(req, env), action: `network.${action}`,
  }) };
  const accounts = createCustomerPasskeyAccountAdapter({ User, limiter: accountLimiter, createToken });
  const verifier = createPasskeyVerifier({ library, rpId, allowedOrigins: ['https://jamestown.ng'] });
  const challenges = createPasskeyChallengeStore({ Challenge, scope: 'customer' });
  const credentials = createPasskeyCredentialStore({ Credential, scope: 'customer', queueEnrollmentNotice: true });
  const registrationFactory = ({ authorize }) => createPasskeyRegistration({ library, verifier,
    challenges, credentials, accounts, authorize, rpId });
  const enrollment = createCustomerPasskeyEnrollment({ accounts, registrationFactory,
    grants: createCustomerPasskeyEnrollmentGrantStore({ Grant }),
    verifyPassword: async (id, password) => {
      const user = await User.findById(id).select('+password').lean();
      if (!user || typeof user.password !== 'string') return false;
      const result = await checkWithLimit(User, id, 'password', () => bcrypt.compare(password, user.password));
      return result.ok === true;
    },
  });
  const passkeys = createPasskeyAuthentication({ library, verifier, challenges, credentials, accounts, rpId });
  const login = createCustomerPasskeyLogin({ findEligibleAccount: accounts.findEligibleAccount,
    pending: createCustomerPasskeyPendingStore({ Pending }), passkeys, issueSession: accounts.issueSession });
  return {
    login: createCustomerPasskeyHttp({ login, library, rpId, limiter: network }),
    enrollment: createCustomerPasskeyEnrollmentHttp({ enrollment, limiter: network, hasActivePasskey: credentials.hasActive,
      resolveAuthentication: createCustomerPasskeyAuthResolver({ jwt, User, secret: jwtSecret }) }),
  };
}

module.exports = { createCustomerPasskeyRuntime };
