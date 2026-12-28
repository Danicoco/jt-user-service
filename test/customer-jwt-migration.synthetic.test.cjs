'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.JWT_SECRET = 'synthetic-legacy-secret';
const jwt = require('jsonwebtoken');
const { verifyCustomerToken, signCustomerToken, passkeySessionSecret } = require('../src/utils/customerJwt');
const next = 'synthetic-next-key-with-at-least-32-bytes';
const legacy = process.env.JWT_SECRET;
const config = { JWT_SECRET: legacy, CUSTOMER_JWT_NEXT_SECRET: next, CUSTOMER_JWT_VERIFY_V2: 'true' };
const payload = { id: 'synthetic', isGen: true, sessionVersion: 0 };
const verify = (token, env) => new Promise(resolve => verifyCustomerToken(token, (error, claims) => resolve({ error, claims }), env));

test('legacy issuance remains unchanged while the migration is off', async () => {
  const token = signCustomerToken(payload, { expiresIn: 60 }, { JWT_SECRET: legacy });
  assert.equal(jwt.decode(token, { complete: true }).header.kid, undefined);
  assert.equal((await verify(token, { JWT_SECRET: legacy })).claims.id, 'synthetic');
});

test('migration accepts old and new tokens and rejects wrong or expired signatures', async () => {
  const oldToken = jwt.sign(payload, legacy, { expiresIn: 60 });
  const newToken = signCustomerToken(payload, { expiresIn: 60 }, { ...config, CUSTOMER_JWT_ISSUE_V2: 'true' });
  assert.equal(jwt.decode(newToken, { complete: true }).header.kid, 'jamestown-customer-v2');
  assert.equal((await verify(oldToken, config)).claims.id, 'synthetic');
  assert.equal((await verify(newToken, config)).claims.id, 'synthetic');
  assert.ok((await verify(oldToken, { ...config, CUSTOMER_JWT_ALLOW_LEGACY: 'false' })).error);
  assert.equal((await verify(newToken, { ...config, CUSTOMER_JWT_ALLOW_LEGACY: 'false' })).claims.id, 'synthetic');
  const wrong = jwt.sign(payload, legacy, { keyid: 'jamestown-customer-v2', expiresIn: 60 });
  assert.ok((await verify(wrong, config)).error);
  const expired = jwt.sign(payload, next, { keyid: 'jamestown-customer-v2', expiresIn: -1 });
  assert.ok((await verify(expired, config)).error);
  const wrongAlgorithm = jwt.sign(payload, next, { algorithm: 'HS384', keyid: 'jamestown-customer-v2', expiresIn: 60 });
  assert.ok((await verify(wrongAlgorithm, config)).error);
});

test('bad new configuration fails closed without breaking legacy verification', async () => {
  assert.throws(() => signCustomerToken(payload, { expiresIn: 60 }, { ...config, CUSTOMER_JWT_VERIFY_V2: 'false', CUSTOMER_JWT_ISSUE_V2: 'true' }));
  assert.throws(() => passkeySessionSecret({ ...config, CUSTOMER_JWT_NEXT_SECRET: 'short', CUSTOMER_JWT_ISSUE_V2: 'true' }));
  assert.throws(() => passkeySessionSecret({ ...config, ACCOUNT_SECURITY_LIMITER_SECRET: next, CUSTOMER_JWT_ISSUE_V2: 'true' }));
  assert.equal(passkeySessionSecret({ ...config, CUSTOMER_JWT_ISSUE_V2: 'true' }), next);
  const oldToken = jwt.sign(payload, legacy, { expiresIn: 60 });
  assert.equal((await verify(oldToken, { ...config, CUSTOMER_JWT_NEXT_SECRET: 'short' })).claims.id, 'synthetic');
  const newToken = jwt.sign(payload, next, { keyid: 'jamestown-customer-v2', expiresIn: 60 });
  assert.ok((await verify(newToken, { ...config, CUSTOMER_JWT_NEXT_SECRET: 'short' })).error);
});
