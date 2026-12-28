'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createCustomerPasskeyEnrollmentHttp } = require('../src/services/customerPasskeyEnrollmentHttp');
const { createPasskeyCredentialStore } = require('../src/services/passkeyCredentialStore');

const enrollment = { authorize() {}, begin() {}, complete() {} };
const response = () => ({ code: 200, headers: {}, set(k, v) { this.headers[k] = v; return this; },
  status(v) { this.code = v; return this; }, json(v) { this.body = v; return this; } });

test('status requires authentication and reports only the current account status', async () => {
  let identity = { accountId: 'synthetic', sessionVersion: 3, email: 'test@example.invalid' };
  const seen = [];
  const h = createCustomerPasskeyEnrollmentHttp({ enrollment, resolveAuthentication: async () => identity,
    limiter: { consume: async () => true }, hasActivePasskey: async (...args) => { seen.push(args); return true; } });
  const ok = response(); await h.status({}, ok);
  assert.equal(ok.code, 200); assert.deepEqual(ok.body, { active: true });
  assert.equal(ok.headers['Cache-Control'], 'no-store');
  assert.deepEqual(seen, [['synthetic', 3]]);
  identity = null;
  const unauthorized = response(); await h.status({}, unauthorized);
  assert.equal(unauthorized.code, 401); assert.equal(seen.length, 1);
});

test('status fails closed on limits and database failure', async () => {
  const auth = async () => ({ accountId: 'synthetic', sessionVersion: 0, email: 'test@example.invalid' });
  let h = createCustomerPasskeyEnrollmentHttp({ enrollment, resolveAuthentication: auth,
    limiter: { consume: async () => false }, hasActivePasskey: async () => true });
  let res = response(); await h.status({}, res); assert.equal(res.code, 429);
  h = createCustomerPasskeyEnrollmentHttp({ enrollment, resolveAuthentication: auth,
    limiter: { consume: async () => true }, hasActivePasskey: async () => { throw new Error('private detail'); } });
  res = response(); await h.status({}, res); assert.equal(res.code, 503);
  assert.doesNotMatch(JSON.stringify(res.body), /private detail/);
});

test('credential status checks only unrevoked credentials for the current version', async () => {
  let filter;
  const store = createPasskeyCredentialStore({ scope: 'customer', Credential: {
    exists: async value => { filter = value; return { _id: 'synthetic' }; },
  } });
  assert.equal(await store.hasActive('synthetic', 2), true);
  assert.deepEqual(filter, { scope: 'customer', accountId: 'synthetic', sessionVersion: 2, revokedAt: null });
});
