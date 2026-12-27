'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
const mongoose = require('mongoose');
const express = require('express');
const bcrypt = require('bcryptjs');
const path = require('node:path');
if (process.env.STAGING_DATABASE_URL !== 'mongodb://database:27017/jamestown_auth_test') {
  throw new Error('Only the isolated synthetic database is permitted');
}
const { createCustomerRecoveryRouter } = require('../src/services/customerRecoveryRouter');
const runtimePath = path.resolve(__dirname, '../src/services/customerRecoveryV2Runtime.js');

test('v2 runtime requires rollout readiness and delivers through the injected synthetic mail client', async () => {
  const conn = await mongoose.createConnection(process.env.STAGING_DATABASE_URL, { serverSelectionTimeoutMS: 5000 }).asPromise();
  const prefix = `synthetic_v2_runtime_${crypto.randomUUID().replace(/-/g, '')}`;
  const User = conn.model('RecoveryV2RuntimeUser', new mongoose.Schema({ _id: String, email: String, password: String,
    sessionVersion: Number, isActive: Boolean, isDeleted: Boolean, isVerified: Boolean, recovery: mongoose.Schema.Types.Mixed }), `${prefix}_users`);
  const Limits = conn.model('RecoveryV2RuntimeLimit', new mongoose.Schema({ _id: String, count: Number, expiresAt: Date }), `${prefix}_limits`);
  const id = crypto.randomUUID();
  const email = `${id}@example.invalid`;
  let message;
  let server;
  const originalLoad = Module._load;
  const env = { ACCOUNT_SECURITY_LIMITER_SECRET: 'synthetic-limit-secret-only-for-test-123456',
    PASSWORD_RECOVERY_SECRET: 'synthetic-recovery-secret-only-for-test-123456', ZEP_URL: 'synthetic', ZEP_TOKEN: 'synthetic',
    CUSTOMER_RECOVERY_V2_ENABLED: 'true', ENFORCE_CUSTOMER_SESSION_VERSION: 'true',
    CUSTOMER_RECOVERY_V2_CROSS_SERVICE_READY: 'false', CUSTOMER_RECOVERY_V2_PROXY_LIMITS_REVIEWED: 'true' };
  try {
    await User.create({ _id: id, email, password: 'old', sessionVersion: null, isActive: true, isDeleted: false, isVerified: true });
    Module._load = function(request, parent, isMain) {
      if (parent?.filename === runtimePath) {
        if (request === '../models/user') return { User };
        if (request === '../models/accountSecurityAttempt') return Limits;
        if (request === 'zeptomail') return { SendMailClient: class { async sendMail(payload) { message = payload; } } };
      }
      return originalLoad.apply(this, arguments);
    };
    const { createCustomerRecoveryV2Runtime } = require(runtimePath);
    Module._load = originalLoad;
    assert.throws(() => createCustomerRecoveryV2Runtime({ ...env, PASSWORD_RECOVERY_SECRET: env.ACCOUNT_SECURITY_LIMITER_SECRET }), /independent secrets/);
    const app = express();
    app.use('/api/v1/auth/recovery-v2', createCustomerRecoveryRouter({ express, enabled: true, handlers: createCustomerRecoveryV2Runtime(env) }));
    server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}/api/v1/auth/recovery-v2`;
    const send = (path, body, method = 'POST') => fetch(base + path, { method,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await send('/send/reset/password/otp', { email })).status, 503);
    assert.equal(message, undefined);
    env.CUSTOMER_RECOVERY_V2_CROSS_SERVICE_READY = 'true';
    assert.equal((await send('/send/reset/password/otp', { email })).status, 200);
    assert.equal(message.to[0].email_address.address, email);
    const code = message.htmlbody.match(/<strong>(\d{6})<\/strong>/)[1];
    const verified = await send('/verify/otp', { email, otp: code });
    const grant = (await verified.json()).data.grant;
    assert.equal((await send('/reset/password', { email, grant, newPassword: 'newpassword1!' }, 'PATCH')).status, 200);
    const saved = await User.findById(id).lean();
    assert.equal(saved.sessionVersion, 1);
    assert.equal(await bcrypt.compare('newpassword1!', saved.password), true);
    const olderId = crypto.randomUUID(), olderEmail = `${olderId}@example.invalid`;
    await User.collection.insertOne({ _id: olderId, email: olderEmail, password: 'old',
      isActive: true, isDeleted: false, isVerified: true });
    assert.equal((await send('/send/reset/password/otp', { email: olderEmail })).status, 200);
    const olderCode = message.htmlbody.match(/<strong>(\d{6})<\/strong>/)[1];
    const olderVerified = await send('/verify/otp', { email: olderEmail, otp: olderCode });
    const olderGrant = (await olderVerified.json()).data.grant;
    assert.equal((await send('/reset/password', { email: olderEmail, grant: olderGrant, newPassword: 'newpassword2!' }, 'PATCH')).status, 200);
    assert.equal((await User.findById(olderId).lean()).sessionVersion, 1);
  } finally {
    Module._load = originalLoad;
    if (server) await new Promise((resolve) => server.close(resolve));
    await conn.dropCollection(`${prefix}_users`).catch(() => {});
    await conn.dropCollection(`${prefix}_limits`).catch(() => {});
    await conn.close();
  }
});
