'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractReferralCode, extractBreadInvitationToken } = require('../src/utils/referral');
test('keeps legacy codes unchanged and distinguishes new invitation tokens', () => {
  assert.equal(extractReferralCode({ body: { referralCode: 'ab12cd34' } }), 'AB12CD34');
  assert.equal(extractBreadInvitationToken({ body: { referralCode: 'ab12cd34' } }), null);
  const token = 'a1'.repeat(32);
  assert.equal(extractBreadInvitationToken({ query: { ref: token.toUpperCase() } }), token);
  assert.equal(extractReferralCode({ query: { ref: token } }), null);
  assert.equal(extractBreadInvitationToken({ body: { referralCode: 'g'.repeat(64) } }), null);
});
