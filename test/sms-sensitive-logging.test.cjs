'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('Sendar sends synthetic SMS without writing the key or message to console', async () => {
  const before = { ...process.env };
  process.env.SENDAR_API_KEY = 'synthetic-provider-key';
  process.env.SENDAR_SENDER_ID = 'test';
  process.env.SMS_PROVIDER = 'sendar';
  const captured = [];
  const originalLog = console.log;
  const originalLoad = Module._load;
  let sent;
  try {
    console.log = (...args) => captured.push(args);
    Module._load = function (id, parent, main) {
      if (id === 'axios') return { post: async (...args) => {
        sent = args;
        return { status: 200, data: { status: true, data: [{ status: 'sent', message_id: 'fake' }] } };
      } };
      if (id === '../utils/logger') return { warn: () => {} };
      return originalLoad.apply(this, arguments);
    };
    const { sendOtpSms } = require('../src/services/smsService');
    const result = await sendOtpSms('08012345678', '123456');
    assert.equal(result.status, 'sent');
    assert.equal(sent[2].headers['API-KEY'], 'synthetic-provider-key');
    assert.match(sent[1].contact[0].body, /123456/);
    assert.deepEqual(captured, []);
  } finally {
    console.log = originalLog;
    Module._load = originalLoad;
    for (const name of ['SENDAR_API_KEY', 'SENDAR_SENDER_ID', 'SMS_PROVIDER']) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
  }
});
