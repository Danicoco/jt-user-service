const mongoose = require('mongoose');
const { db } = require('../utils/mongoDb');

const schema = new mongoose.Schema({
  scope: { type: String, enum: ['customer', 'admin'], required: true },
  accountId: { type: String, required: true },
  sessionVersion: { type: Number, required: true, min: 0 },
  credentialId: { type: String, required: true },
  publicKey: { type: Buffer, required: true },
  counter: { type: Number, required: true },
  transports: [String],
  revokedAt: { type: Date, default: null },
  lastUsedAt: Date,
  enrollmentNotice: {
    state: { type: String, enum: ['pending', 'sending', 'delivered'] },
    email: String,
    attempts: { type: Number, default: 0 },
    nextAttemptAt: Date,
    leaseId: String,
    leaseUntil: Date,
    deliveredAt: Date,
  },
}, { timestamps: true, versionKey: false });
schema.index({ scope: 1, credentialId: 1 }, { unique: true });
schema.index({ scope: 1, accountId: 1, revokedAt: 1 });
schema.index({ scope: 1, 'enrollmentNotice.state': 1, 'enrollmentNotice.nextAttemptAt': 1 });
module.exports = db.model('PasskeyCredential', schema);
