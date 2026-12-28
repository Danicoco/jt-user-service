'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPasskeyEnrollmentMailer } = require('../src/services/passkeyEnrollmentMailer');

test('branded notice reaches only the intended address and includes the security warning', async () => {
  let sent;
  const send = createPasskeyEnrollmentMailer({ sendMail: async value => { sent = value; } });
  await send('test@example.invalid');
  assert.equal(sent.to[0].email_address.address, 'test@example.invalid');
  assert.match(sent.subject, /passkey/i);
  assert.match(sent.htmlbody, /Security Notification/);
  assert.match(sent.htmlbody, /not you/i);
  assert.match(sent.htmlbody, /contact Jamestown support/i);
  assert.doesNotMatch(JSON.stringify(sent), /credentialId|publicKey|access.token/i);
  await assert.rejects(send('not-an-email'));
});

test('delivery failures propagate to the retry worker', async () => {
  const send = createPasskeyEnrollmentMailer({ sendMail: async () => { throw new Error('synthetic failure'); } });
  await assert.rejects(send('test@example.invalid'));
});
