const crypto = require('node:crypto');

// A per-subject, per-action fixed-window limiter. Call separately for an
// independently verified network key at the HTTP boundary. Never expose the
// raw identifiers or use this alone as a complete anti-abuse system.
function createSecurityAttemptLimiter({ Collection, secret, limit = 5, windowMs = 15 * 60 * 1000, now = () => Date.now() }) {
  if (!Collection || typeof secret !== 'string' || Buffer.byteLength(secret, 'utf8') < 32 || !Number.isInteger(limit) || limit < 1 || !Number.isInteger(windowMs) || windowMs < 1000) {
    throw new TypeError('Invalid security limiter configuration');
  }
  async function consume({ subject, action }) {
    if (typeof subject !== 'string' || !subject || subject.length > 256 || typeof action !== 'string' || !/^[a-z.]{1,64}$/.test(action)) return false;
    const bucket = Math.floor(now() / windowMs);
    const id = crypto.createHmac('sha256', secret).update(JSON.stringify([action, subject, bucket])).digest('hex');
    const query = { _id: id, count: { $lt: limit } };
    const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 1) * windowMs) } };
    try {
      return Boolean(await Collection.findOneAndUpdate(query, update, { upsert: true, new: true }));
    } catch (error) {
      if (error?.code !== 11000) throw error;
      // A concurrent first insert, or an already exhausted bucket.
      return Boolean(await Collection.findOneAndUpdate(query, update, { upsert: false, new: true }));
    }
  }
  return { consume };
}

module.exports = { createSecurityAttemptLimiter };
