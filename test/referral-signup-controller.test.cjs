'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const parser = require('../src/utils/referral');

test('signup claims a new invitation transactionally and unavailable links do not create users', async () => {
  const original = Module._load;
  let outcome = 'claimed', inserted = 0, sent = 0, captured;
  const user = { findOne: async () => null, create: async (items, options) => {
    assert.ok(options.session); inserted++; return [items[0]];
  } };
  const mocks = {
    '../../../utils': { jsonS: (res, code, message, data) => Object.assign(res, { code, message, data }),
      jsonFailed: (res, data, message, code) => Object.assign(res, { code, message, data }) },
    '../../../models/user': { User: user },
    '../../../models/referral': { findOne: () => ({ lean: async () => null }) },
    '../../../utils/referral': parser,
    '../../../services/referralSignupMode': require('../src/services/referralSignupMode'),
    '../../../utils/phone': { normalizeNigerianPhone: x => x, isValidNigerianPhone: () => true },
    '../../../utils/disposableEmail': { isDisposableEmail: () => false },
    '../../../utils/emails/zeptomail': { SendEmail: () => { sent++; } },
    '../../../utils/emails/notification-template': () => 'email',
    '../../../services/referralV2SignupRuntime': { referralV2SignupRuntime: () => ({ claimAndCreateUser: async x => {
      captured = x; if (outcome === 'claimed') await x.insertUser({ session: {}, signedUpAt: new Date('2026-01-01') });
      return { status: outcome };
    } }) },
    bcryptjs: { hashSync: () => 'hash' }, uuid: { v4: () => 'friend' },
  };
  Module._load = function(request, parent, isMain) {
    if (Object.hasOwn(mocks, request)) return mocks[request];
    if (request.startsWith('../../../')) return {};
    return original.call(this, request, parent, isMain);
  };
  const previous = process.env.NEW_REFERRAL_V2_ENABLED;
  const previousCoverage = process.env.REFERRAL_SIGNUP_COVERAGE_ENABLED;
  const previousProvisional = process.env.REFERRAL_PROVISIONAL_MODE_ENABLED;
  try {
    const controller = require('../src/http/controllers/user/authController');
    const req = { body: { firstName: 'Test', lastName: 'User', email: 'test@example.invalid', password: 'x',
      phoneNumber: '08000000000', gender: 'other', referralCode: 'a'.repeat(64) }, query: {} };
    delete process.env.NEW_REFERRAL_V2_ENABLED;
    const disabled = {}; await controller.signUp(req, disabled);
    assert.equal(disabled.code, 503); assert.equal(inserted, 0);
    process.env.NEW_REFERRAL_V2_ENABLED = 'true';
    const missingCoverage = {}; await controller.signUp(req, missingCoverage);
    assert.equal(missingCoverage.code, 503); assert.equal(inserted, 0);
    process.env.REFERRAL_SIGNUP_COVERAGE_ENABLED = 'true';
    outcome = 'unavailable'; const unavailable = {}; await controller.signUp(req, unavailable);
    assert.equal(unavailable.code, 409); assert.equal(unavailable.data.code, 'REFERRAL_UNAVAILABLE'); assert.equal(inserted, 0);
    outcome = 'claimed'; const success = {}; await controller.signUp(req, success);
    assert.equal(success.code, 200); assert.equal(inserted, 1); assert.equal(sent, 1);
    assert.equal(captured.token, 'a'.repeat(64)); assert.equal(captured.friendId, 'friend');
    process.env.REFERRAL_PROVISIONAL_MODE_ENABLED = 'true';
    const conflict = {}; await controller.signUp(req, conflict); assert.equal(conflict.code, 503); assert.equal(inserted, 1);
    delete process.env.REFERRAL_SIGNUP_COVERAGE_ENABLED;
    const provisional = {}; await controller.signUp(req, provisional); assert.equal(provisional.code, 200); assert.equal(inserted, 2);
  } finally {
    Module._load = original;
    if (previous == null) delete process.env.NEW_REFERRAL_V2_ENABLED; else process.env.NEW_REFERRAL_V2_ENABLED = previous;
    if (previousCoverage == null) delete process.env.REFERRAL_SIGNUP_COVERAGE_ENABLED; else process.env.REFERRAL_SIGNUP_COVERAGE_ENABLED = previousCoverage;
    if (previousProvisional == null) delete process.env.REFERRAL_PROVISIONAL_MODE_ENABLED; else process.env.REFERRAL_PROVISIONAL_MODE_ENABLED = previousProvisional;
  }
});
