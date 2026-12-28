'use strict';

// Opt-in candidate; enabling requires reviewed secrets, proxy limits, mail and
// cross-service session-version enforcement. Never log codes or mail payloads.
const bcrypt = require('bcryptjs');
const { SendMailClient } = require('zeptomail');
const { User } = require('../models/user');
const Collection = require('../models/accountSecurityAttempt');
const { createPasswordRecovery } = require('./passwordRecovery');
const { createSecurityAttemptLimiter } = require('./securityAttemptLimiter');
const { createCustomerRecoveryHandlers } = require('./customerRecoveryHandlers');
const { customerSecurityNetworkSubject } = require('./customerSecurityNetworkSubject');

function createCustomerRecoveryV2Runtime(env = process.env) {
  const limiterSecret = env.ACCOUNT_SECURITY_LIMITER_SECRET;
  const recoverySecret = env.PASSWORD_RECOVERY_SECRET;
  if (typeof limiterSecret !== 'string' || Buffer.byteLength(limiterSecret, 'utf8') < 32 ||
      typeof recoverySecret !== 'string' || Buffer.byteLength(recoverySecret, 'utf8') < 32 ||
      limiterSecret === recoverySecret || !env.ZEP_URL || !env.ZEP_TOKEN) {
    throw new Error('Recovery v2 requires independent secrets and mail configuration');
  }
  const mail = new SendMailClient({ url: env.ZEP_URL, token: env.ZEP_TOKEN });
  const accountLimiter = createSecurityAttemptLimiter({ Collection, secret: limiterSecret });
  const networkLimiter = createSecurityAttemptLimiter({ Collection, secret: limiterSecret, limit: 100 });
  const limiter = { consume: (input) => (input.action.startsWith('network.') ? networkLimiter : accountLimiter).consume(input) };
  const recovery = createPasswordRecovery({ User, limiter, secret: recoverySecret });
  return createCustomerRecoveryHandlers({
    findUser: (email) => User.findOne({ email, isActive: { $ne: false }, isDeleted: { $ne: true }, isVerified: true }).select('_id email').lean(),
    recovery, limiter, bcrypt,
    notify: async (user, code) => {
      if (!/^\d{6}$/.test(code) || typeof user.email !== 'string') throw new Error('Invalid recovery email');
      await mail.sendMail({
        from: { address: 'noreply@jamestown.ng', name: 'Jamestown' },
        to: [{ email_address: { address: user.email } }],
        subject: 'Password recovery code',
        htmlbody: `<p>Your Jamestown password recovery code is <strong>${code}</strong>.</p><p>It expires in 10 minutes. If you did not request it, ignore this message.</p>`,
      });
    },
    onNotifyFailure: () => console.error('Customer recovery delivery failed'),
    // The optional proxy header must not be enabled until its trust is verified.
    networkSubject: async (req) => customerSecurityNetworkSubject(req, env),
    isReady: () => env.CUSTOMER_RECOVERY_V2_ENABLED === 'true' &&
      env.ENFORCE_CUSTOMER_SESSION_VERSION === 'true' &&
      env.CUSTOMER_RECOVERY_V2_CROSS_SERVICE_READY === 'true' &&
      env.CUSTOMER_RECOVERY_V2_PROXY_LIMITS_REVIEWED === 'true',
  });
}

module.exports = { createCustomerRecoveryV2Runtime };
