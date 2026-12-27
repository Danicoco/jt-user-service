const mongoose = require('mongoose');
const { db } = require('../utils/mongoDb');

// An internal ceremony record, never an authentication token.
const schema = new mongoose.Schema({
  _id: String,
  scope: { type: String, enum: ['customer', 'admin'], required: true },
  accountId: { type: String, required: true },
  purpose: { type: String, enum: ['register', 'authenticate'], required: true },
  binding: { type: String, required: true },
  challenge: { type: String, required: true },
  sessionVersion: { type: Number, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = db.model('PasskeyChallenge', schema);
