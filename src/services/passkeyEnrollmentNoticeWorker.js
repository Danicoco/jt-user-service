'use strict';
const crypto = require('node:crypto');

// At-least-once delivery: a crash after the mail provider accepts a message
// may result in a duplicate. No credential or token is included in the mail.
function createPasskeyEnrollmentNoticeWorker({ Credential, send, now = () => Date.now(),
  intervalMs = 15000, leaseMs = 60000, onFailure = () => {} }) {
  if (!Credential || typeof send !== 'function' || typeof onFailure !== 'function' ||
      intervalMs < 1000 || leaseMs < 30000) throw new TypeError('Invalid passkey notice worker');
  let timer = null, busy = false;
  async function runOnce() {
    if (busy) return false;
    busy = true;
    const current = now();
    const leaseId = crypto.randomUUID();
    let row;
    try {
      row = await Credential.findOneAndUpdate({ scope: 'customer',
        'enrollmentNotice.state': { $in: ['pending', 'sending'] },
        'enrollmentNotice.nextAttemptAt': { $lte: new Date(current) },
        $or: [{ 'enrollmentNotice.leaseUntil': { $exists: false } },
          { 'enrollmentNotice.leaseUntil': null }, { 'enrollmentNotice.leaseUntil': { $lte: new Date(current) } }],
      }, { $set: { 'enrollmentNotice.state': 'sending', 'enrollmentNotice.leaseId': leaseId,
        'enrollmentNotice.leaseUntil': new Date(current + leaseMs) }, $inc: { 'enrollmentNotice.attempts': 1 } },
      { new: true, sort: { 'enrollmentNotice.nextAttemptAt': 1 } }).lean();
      if (!row) return false;
      const email = row.enrollmentNotice?.email;
      if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Invalid notice destination');
      let timeout;
      try {
        await Promise.race([send(email), new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Notice delivery timed out')), 15000);
        })]);
      } finally { clearTimeout(timeout); }
      await Credential.updateOne({ _id: row._id, 'enrollmentNotice.leaseId': leaseId }, {
        $set: { 'enrollmentNotice.state': 'delivered', 'enrollmentNotice.deliveredAt': new Date(now()) },
        $unset: { 'enrollmentNotice.email': '', 'enrollmentNotice.leaseId': '', 'enrollmentNotice.leaseUntil': '', 'enrollmentNotice.nextAttemptAt': '' },
      });
      return true;
    } catch (_) {
      onFailure();
      if (row) {
        const attempts = Math.min(Number(row.enrollmentNotice?.attempts) || 1, 10);
        const delay = Math.min(3600000, 15000 * (2 ** (attempts - 1)));
        await Credential.updateOne({ _id: row._id, 'enrollmentNotice.leaseId': leaseId }, {
          $set: { 'enrollmentNotice.state': 'pending', 'enrollmentNotice.nextAttemptAt': new Date(now() + delay) },
          $unset: { 'enrollmentNotice.leaseId': '', 'enrollmentNotice.leaseUntil': '' },
        });
      }
      return false;
    } finally { busy = false; }
  }
  function start() {
    if (timer) return;
    timer = setInterval(() => { void runOnce().catch(() => onFailure()); }, intervalMs);
    timer.unref?.();
    void runOnce().catch(() => onFailure());
  }
  function stop() { if (timer) clearInterval(timer); timer = null; }
  return { runOnce, start, stop };
}
module.exports = { createPasskeyEnrollmentNoticeWorker };
