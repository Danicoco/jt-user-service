'use strict';

function createPasskeyEnrollmentMailer(client) {
  if (typeof client?.sendMail !== 'function') throw new TypeError('Mail client required');
  return async function sendEnrollmentNotice(email) {
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new TypeError('Invalid notice destination');
    }
    await client.sendMail({ from: { address: 'noreply@jamestown.ng', name: 'Jamestown' },
      to: [{ email_address: { address: email } }], subject: 'A passkey was added to your Jamestown account',
      htmlbody: '<p>A passkey was added to your Jamestown account.</p><p>If this was not you, change your password and contact Jamestown support immediately.</p>' });
  };
}
module.exports = { createPasskeyEnrollmentMailer };
