const mongoose = require('mongoose');
const { db } = require('../utils/mongoDb');
const schema = new mongoose.Schema({
  _id: String,
  accountId: { type: String, required: true },
  sessionVersion: { type: Number, required: true, min: 0 },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = db.model('CustomerPasskeyEnrollmentGrant', schema);
