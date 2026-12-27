'use strict';
const mongoose = require('mongoose');
const { db } = require('../utils/mongoDb');
const schema = new mongoose.Schema({ _id: String, count: Number, expiresAt: Date },
  { versionKey: false, bufferCommands: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = db.models.AccountSecurityAttempt || db.model('AccountSecurityAttempt', schema);
