'use strict';
// Disposable synthetic account, credentials and Mongo collections only.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const library = require('@simplewebauthn/server');
const { encodeCBOR } = require('@levischuck/tiny-cbor');
const root = '../src';
const { createCustomerPasskeyRuntime } = require(`${root}/services/customerPasskeyRuntime`);
const { createCustomerPasskeyRouter } = require(`${root}/services/customerPasskeyRouter`);
const { checkWithLimit } = require(`${root}/utils/attemptLimit`);
const { createPasskeyEnrollmentNoticeWorker } = require(`${root}/services/passkeyEnrollmentNoticeWorker`);

test('passkey routes enroll and issue a new-key session using synthetic WebAuthn and Mongo', async (t) => {
  if (process.env.STAGING_DATABASE_URL !== 'mongodb://database:27017/jamestown_auth_test') throw Error('Synthetic database required');
  const conn = await mongoose.createConnection(process.env.STAGING_DATABASE_URL, { serverSelectionTimeoutMS: 5000 }).asPromise();
  const prefix = `synthetic_pk_runtime_${crypto.randomUUID().replace(/-/g, '')}`;
  const model = (name, fields, suffix) => conn.model(name, new mongoose.Schema(fields, { versionKey: false }), `${prefix}_${suffix}`);
  const User = model('RuntimeUser', { _id: String, email: String, password: { type: String, select: false },
    isActive: Boolean, isDeleted: Boolean, isVerified: Boolean, isPhoneVerified: Boolean, sessionVersion: Number,
    passwordAttempts: Number, passwordLockedUntil: Date }, 'users');
  const Challenge = model('RuntimeChallenge', { _id: String, scope: String, accountId: String, purpose: String,
    binding: String, challenge: String, sessionVersion: Number, expiresAt: Date }, 'challenges');
  const Credential = model('RuntimeCredential', { scope: String, accountId: String, sessionVersion: Number,
    credentialId: String, publicKey: Buffer, counter: Number, transports: [String], revokedAt: { type: Date, default: null }, lastUsedAt: Date,
    enrollmentNotice: { state: String, email: String, attempts: Number, nextAttemptAt: Date, leaseId: String, leaseUntil: Date, deliveredAt: Date } }, 'credentials');
  Credential.schema.index({ scope: 1, credentialId: 1 }, { unique: true });
  await Credential.init();
  const pendingFields = { _id: String, accountId: String, sessionVersion: Number, expiresAt: Date };
  const Grant = model('RuntimeGrant', pendingFields, 'grants');
  const Pending = model('RuntimePending', pendingFields, 'pending');
  const Attempt = model('RuntimeAttempt', { _id: String, count: Number, expiresAt: Date }, 'attempts');
  t.after(async () => {
    for (const suffix of ['users', 'challenges', 'credentials', 'grants', 'pending', 'attempts']) {
      await conn.dropCollection(`${prefix}_${suffix}`).catch(() => {});
    }
    await conn.close();
  });
  const env = { JWT_SECRET: 'synthetic-legacy-secret', CUSTOMER_JWT_NEXT_SECRET: crypto.randomBytes(32).toString('hex'), CUSTOMER_JWT_VERIFY_V2: 'true', CUSTOMER_JWT_ISSUE_V2: 'true', ACCOUNT_SECURITY_LIMITER_SECRET: crypto.randomBytes(32).toString('hex') };
  const accountId = crypto.randomUUID(), email = 'test@example.invalid';
  await User.create({ _id: accountId, email, password: await bcrypt.hash('synthetic-password', 8),
    isActive: true, isDeleted: false, isVerified: true, isPhoneVerified: true, sessionVersion: 1 });
  const makeSession = () => ({ token: require('../src/utils/customerJwt').signCustomerToken({ id: accountId, isGen: true, is_user: true, sessionVersion: 1 }, { expiresIn: 300 }, env), token_type: 'jwt', expiresIn: 300 });
  const runtime = createCustomerPasskeyRuntime({ env, library, jwt, bcrypt, User, Challenge, Credential,
    Grant, Pending, Attempt, checkWithLimit, createToken: makeSession });
  const app = express();
  app.use('/api/v1/auth/passkeys', createCustomerPasskeyRouter({ express, enabled: true, ...runtime }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/auth/passkeys`;
  async function post(path, data, token) {
    const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(data) });
    return { status: response.status, body: await response.json() };
  }
  const token = makeSession().token;
  assert.equal((await post('/enrollment/status', {})).status, 401);
  assert.deepEqual((await post('/enrollment/status', {}, token)).body, { active: false });
  assert.equal((await post('/enrollment/authorize', { password: 'wrong-synthetic-password' }, token)).status, 401);
  assert.equal(await Credential.countDocuments({}), 0);
  const auth = await post('/enrollment/authorize', { password: 'synthetic-password' }, token);
  assert.equal(auth.status, 200);
  const begin = await post('/enrollment/begin', { grant: auth.body.grant }, token);
  assert.equal(begin.status, 200);
  const rpId = 'jamestown.ng', origin = 'https://jamestown.ng';
  const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = pair.publicKey.export({ format: 'jwk' });
  const id = crypto.randomBytes(32), credentialId = id.toString('base64url');
  const cose = encodeCBOR(new Map([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x, 'base64url'))], [-3, new Uint8Array(Buffer.from(jwk.y, 'base64url'))]]));
  const hash = crypto.createHash('sha256').update(rpId).digest(), length = Buffer.alloc(2);
  length.writeUInt16BE(id.length);
  const authData = Buffer.concat([hash, Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), length, id, Buffer.from(cose)]);
  const attestation = encodeCBOR(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)]]));
  const clientData = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  const registration = { id: credentialId, rawId: credentialId, type: 'public-key', clientExtensionResults: {}, response: {
    clientDataJSON: clientData('webauthn.create', begin.body.options.challenge).toString('base64url'),
    attestationObject: Buffer.from(attestation).toString('base64url'), transports: ['internal'],
  } };
  const complete = await post('/enrollment/complete', { grant: auth.body.grant, ceremonyId: begin.body.ceremonyId, response: registration }, token);
  assert.equal(complete.status, 200);
  assert.deepEqual((await post('/enrollment/status', {}, token)).body, { active: true });
  let notice = await Credential.findOne({ credentialId }).lean();
  assert.equal(notice.enrollmentNotice.state, 'pending');
  assert.equal(notice.enrollmentNotice.email, email);
  let clock = Date.now() + 1000, calls = 0;
  const failureWorker = createPasskeyEnrollmentNoticeWorker({ Credential, now: () => clock,
    send: async () => { throw new Error('synthetic outage'); } });
  assert.equal(await failureWorker.runOnce(), false);
  notice = await Credential.findOne({ credentialId }).lean();
  assert.equal(notice.enrollmentNotice.state, 'pending');
  assert.equal(notice.enrollmentNotice.attempts, 1);
  clock = notice.enrollmentNotice.nextAttemptAt.getTime() + 1;
  const deliver = async (address) => { assert.equal(address, email); calls++; };
  const workers = [1, 2].map(() => createPasskeyEnrollmentNoticeWorker({ Credential, send: deliver, now: () => clock }));
  await Promise.all(workers.map((worker) => worker.runOnce()));
  assert.equal(calls, 1);
  notice = await Credential.findOne({ credentialId }).lean();
  assert.equal(notice.enrollmentNotice.state, 'delivered');
  assert.equal(notice.enrollmentNotice.email, undefined);
  await Credential.create({ scope: 'customer', accountId, sessionVersion: 1,
    credentialId: 'stale_synthetic', publicKey: Buffer.from([1]), counter: 0,
    enrollmentNotice: { state: 'sending', email, attempts: 1,
      nextAttemptAt: new Date(clock - 2000), leaseId: 'expired-lease', leaseUntil: new Date(clock - 1000) } });
  assert.equal(await workers[0].runOnce(), true);
  assert.equal(calls, 2);
  assert.equal((await Credential.findOne({ credentialId: 'stale_synthetic' }).lean()).enrollmentNotice.state, 'delivered');
  assert.equal((await post('/enrollment/complete', { grant: auth.body.grant, ceremonyId: begin.body.ceremonyId, response: registration }, token)).status, 401);
  const login = await post('/login/begin', { email });
  assert.equal(login.status, 200);
  const data = clientData('webauthn.get', login.body.options.challenge), count = Buffer.alloc(4);
  count.writeUInt32BE(1);
  const assertionData = Buffer.concat([hash, Buffer.from([0x05]), count]);
  const assertion = { id: credentialId, rawId: credentialId, type: 'public-key', clientExtensionResults: {}, response: {
    clientDataJSON: data.toString('base64url'), authenticatorData: assertionData.toString('base64url'),
    signature: crypto.sign('sha256', Buffer.concat([assertionData, crypto.createHash('sha256').update(data).digest()]), pair.privateKey).toString('base64url'),
  } };
  const body = { pending: login.body.pending, ceremonyId: login.body.ceremonyId, response: assertion };
  const signedIn = await post('/login/complete', body);
  assert.equal(signedIn.status, 200);
  assert.equal(jwt.verify(signedIn.body.data.token, env.CUSTOMER_JWT_NEXT_SECRET).id, accountId);
  assert.equal((await post('/login/complete', body)).status, 401);
  await Credential.updateMany({ scope: 'customer', accountId }, { $set: { revokedAt: new Date() } });
  assert.deepEqual((await post('/enrollment/status', {}, token)).body, { active: false });
});
