'use strict';
const jwt = require('jsonwebtoken');
const config = require('../config/jwt');

const NEXT_KEY_ID = 'jamestown-customer-v2';
function nextSecret(env = process.env) {
  const next = env.CUSTOMER_JWT_NEXT_SECRET;
  if (typeof next !== 'string' || Buffer.byteLength(next, 'utf8') < 32 ||
      [env.JWT_SECRET, env.ACCOUNT_SECURITY_LIMITER_SECRET, env.PASSWORD_RECOVERY_SECRET].includes(next)) {
    throw new Error('Customer signing key unavailable');
  }
  return next;
}

function verifyCustomerToken(token, callback, env = process.env) {
  if (env.CUSTOMER_JWT_VERIFY_V2 === 'true') {
    const header = jwt.decode(token, { complete: true })?.header;
    if (header?.kid === NEXT_KEY_ID) {
      let secret;
      try { secret = nextSecret(env); } catch (error) { return callback(error); }
      return jwt.verify(token, secret, { algorithms: ['HS256'] }, callback);
    }
    if (env.CUSTOMER_JWT_ALLOW_LEGACY === 'false') return callback(new Error('Legacy customer token disabled'));
  }
  return jwt.verify(token, config.jwt_secret, callback);
}

function signCustomerToken(payload, options, env = process.env) {
  if (env.CUSTOMER_JWT_ISSUE_V2 !== 'true') return jwt.sign(payload, config.jwt_secret, options);
  if (env.CUSTOMER_JWT_VERIFY_V2 !== 'true') throw new Error('Customer verifier is not ready');
  return jwt.sign(payload, nextSecret(env), { ...options, algorithm: 'HS256', keyid: NEXT_KEY_ID });
}

function passkeySessionSecret(env = process.env) {
  if (env.CUSTOMER_JWT_ISSUE_V2 !== 'true') return env.JWT_SECRET;
  if (env.CUSTOMER_JWT_VERIFY_V2 !== 'true') throw new Error('Customer verifier is not ready');
  return nextSecret(env);
}

module.exports = { verifyCustomerToken, signCustomerToken, passkeySessionSecret };
