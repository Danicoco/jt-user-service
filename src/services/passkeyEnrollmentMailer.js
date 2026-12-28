'use strict';

// Static content: never place credentials, one-time codes or account data in
// an enrollment notice. Inline styles match Jamestown's existing mail format.
const enrollmentNoticeHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Jamestown Security Notification</title>
</head>
<body style="margin:0;padding:24px 12px;background:#f5f7fa;font-family:Arial,Helvetica,sans-serif;color:#333333;">
  <div style="max-width:600px;margin:auto;background:#ffffff;border-radius:10px;overflow:hidden;">
    <div style="background:#0a2540;color:#ffffff;text-align:center;padding:30px 20px;">
      <h1 style="margin:0;font-size:26px;font-weight:600;">Security Notification</h1>
    </div>
    <div style="padding:30px 25px;font-size:15px;line-height:1.6;">
      <h2 style="margin-top:0;font-size:20px;color:#0a2540;">A passkey was added</h2>
      <p>A passkey was added to your Jamestown account.</p>
      <p>If this was you, no action is needed.</p>
      <p><strong>If this was not you, change your password immediately and contact Jamestown support.</strong></p>
      <p>Jamestown Security</p>
    </div>
    <div style="text-align:center;padding:20px;font-size:13px;color:#777777;">
      This is an automated message, please do not reply.
    </div>
  </div>
</body>
</html>`;

function createPasskeyEnrollmentMailer(client) {
  if (typeof client?.sendMail !== 'function') throw new TypeError('Mail client required');
  return async function sendEnrollmentNotice(email) {
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new TypeError('Invalid notice destination');
    }
    await client.sendMail({ from: { address: 'noreply@jamestown.ng', name: 'Jamestown' },
      to: [{ email_address: { address: email } }], subject: 'A passkey was added to your Jamestown account',
      htmlbody: enrollmentNoticeHtml });
  };
}
module.exports = { createPasskeyEnrollmentMailer };
