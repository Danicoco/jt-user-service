const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const Module = require('node:module');
const mongoose = require('mongoose');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
if (process.env.STAGING_DATABASE_URL !== 'mongodb://database:27017/jamestown_auth_test') throw Error('Synthetic database required');
process.env.JWT_SECRET = 'synthetic-test-only-secret';

test('candidate legacy reset consumes the OTP and increments the session version', async () => {
  const conn = await mongoose.createConnection(process.env.STAGING_DATABASE_URL, { serverSelectionTimeoutMS: 5000 }).asPromise();
  const name = `synthetic_a05_reset_${crypto.randomUUID().replace(/-/g, '')}`;
  const schema = new mongoose.Schema({ _id: String, email: String, password: { type: String, select: false },
    resetOtp: { type: String, select: false }, resetOtpExpires: { type: Date, select: false },
    resetOtpAttempts: Number, resetOtpLockedUntil: Date, passwordAttempts: Number, passwordLockedUntil: Date,
    sessionVersion: { type: Number, default: 0 } });
  const User = conn.model('SyntheticA05ResetUser', schema, name);
  const originalLoad = Module._load;
  let server;
  try {
    const id = crypto.randomUUID();
    await User.create({ _id: id, email: 'customer@example.invalid', password: await bcrypt.hash('old-password', 8),
      resetOtp: await bcrypt.hash('123456', 8), resetOtpExpires: new Date(Date.now() + 60000), sessionVersion: 4 });
    Module._load = function (name, parent, isMain) {
      if (name.endsWith('/models/user')) return { User };
      if (name === '../../../utils') return {
        jsonS: (res, status, message, data) => res.status(status).json({ message, data }),
        jsonFailed: (res, data, message, status = 400) => res.status(status).json({ message, data }),
      };
      if (name.startsWith('../../../') && !name.endsWith('/utils/attemptLimit') &&
          !name.endsWith('/utils/customerJwt') && !name.endsWith('/config/jwt')) return {};
      return originalLoad.call(this, name, parent, isMain);
    };
    const controller = require('../src/http/controllers/user/authController');
    Module._load = originalLoad;
    const app = express(); app.use(express.json()); app.patch('/reset', controller.resetPassword);
    server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    const url = `http://127.0.0.1:${server.address().port}/reset`;
    const reset = (otp, email = 'customer@example.invalid') => fetch(url, { method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, otp, newPassword: 'new-password' }) });
    assert.equal((await reset('000000')).status, 400);
    assert.equal((await reset('123456')).status, 200);
    assert.equal((await reset('123456')).status, 400);
    const saved = await User.findById(id).select('+password +resetOtp').lean();
    assert.equal(saved.sessionVersion, 5);
    assert.equal(saved.resetOtp, undefined);
    assert.equal(await bcrypt.compare('new-password', saved.password), true);
    assert.equal(jwt.verify(controller.getToken(saved).token, process.env.JWT_SECRET).sessionVersion, 5);
    process.env.CUSTOMER_JWT_NEXT_SECRET = 'synthetic-next-key-with-at-least-32-bytes';
    process.env.CUSTOMER_JWT_VERIFY_V2 = 'true';
    process.env.CUSTOMER_JWT_ISSUE_V2 = 'true';
    const newToken = controller.getToken(saved).token;
    assert.equal(jwt.decode(newToken, { complete: true }).header.kid, 'jamestown-customer-v2');
    assert.equal(jwt.verify(newToken, process.env.CUSTOMER_JWT_NEXT_SECRET).sessionVersion, 5);
    delete process.env.CUSTOMER_JWT_ISSUE_V2;
    delete process.env.CUSTOMER_JWT_VERIFY_V2;
    delete process.env.CUSTOMER_JWT_NEXT_SECRET;
    const oldId = crypto.randomUUID();
    await User.create({ _id: oldId, email: 'older@example.invalid', password: await bcrypt.hash('old-password', 8),
      resetOtp: await bcrypt.hash('123456', 8), resetOtpExpires: new Date(Date.now() + 60000), sessionVersion: null });
    assert.equal((await reset('123456', 'older@example.invalid')).status, 200);
    assert.equal((await User.findById(oldId).lean()).sessionVersion, 1);
    const missingId = crypto.randomUUID();
    await User.collection.insertOne({ _id: missingId, email: 'missing@example.invalid', password: await bcrypt.hash('old-password', 8),
      resetOtp: await bcrypt.hash('123456', 8), resetOtpExpires: new Date(Date.now() + 60000) });
    assert.equal((await reset('123456', 'missing@example.invalid')).status, 200);
    assert.equal((await User.findById(missingId).lean()).sessionVersion, 1);
  } finally {
    Module._load = originalLoad;
    if (server) await new Promise((resolve) => server.close(resolve));
    await conn.dropCollection(name).catch(() => {}); await conn.close();
  }
});
