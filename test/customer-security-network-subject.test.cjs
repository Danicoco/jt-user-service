'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { customerSecurityNetworkSubject } = require('../src/services/customerSecurityNetworkSubject');
const { createSecurityAttemptLimiter } = require('../src/services/securityAttemptLimiter');

const req = (value, rawHeaders = ['do-connecting-ip', value]) => ({
  socket: { remoteAddress: '10.0.0.4' },
  headers: { 'do-connecting-ip': value, 'x-forwarded-for': '192.0.2.9' },
  rawHeaders,
  ip: '192.0.2.9',
});
const configured = { CUSTOMER_SECURITY_NETWORK_SOURCE: 'digitalocean', CUSTOMER_SECURITY_PROXY_TRUST_VERIFIED: 'true' };

test('default preserves socket peer regardless of forwarded input', () => {
  assert.equal(customerSecurityNetworkSubject(req('192.0.2.1'), {}), '10.0.0.4');
});

test('proxy header is never trusted without an explicit operator assertion', () => {
  assert.equal(customerSecurityNetworkSubject(req('192.0.2.1'), { CUSTOMER_SECURITY_NETWORK_SOURCE: 'digitalocean' }), null);
  assert.equal(customerSecurityNetworkSubject(req('192.0.2.1'), { CUSTOMER_SECURITY_NETWORK_SOURCE: 'unexpected' }), null);
});

test('configured source requires a single syntactically valid client address', () => {
  for (const value of ['', '192.0.2.1, 192.0.2.2', ' 192.0.2.1', 'not-an-ip', undefined]) {
    assert.equal(customerSecurityNetworkSubject(req(value), configured), null);
  }
  assert.equal(customerSecurityNetworkSubject(req('192.0.2.1', ['Do-Connecting-IP', '192.0.2.1', 'do-connecting-ip', '192.0.2.2']), configured), null);
  assert.equal(customerSecurityNetworkSubject(req('192.0.2.1', []), configured), null);
  assert.equal(customerSecurityNetworkSubject(req('192.0.2.1'), configured), '192.0.2.1');
});

test('equivalent IPv6 and IPv4-mapped addresses use the same limiter subject', () => {
  assert.equal(customerSecurityNetworkSubject(req('2001:0db8:0:0:0:0:0:1'), configured), '2001:db8::1');
  assert.equal(customerSecurityNetworkSubject(req('::ffff:192.0.2.1'), configured), '192.0.2.1');
});

test('network limiter isolates verified client subjects and ignores forged forwarding headers', async () => {
  const counts = new Map();
  const Collection = { findOneAndUpdate: async (query, _update, options) => {
    const count = counts.get(query._id) || 0;
    if (count >= query.count.$lt) {
      if (options.upsert) { const e = new Error('duplicate synthetic bucket'); e.code = 11000; throw e; }
      return null;
    }
    counts.set(query._id, count + 1);
    return { count: count + 1 };
  } };
  const limiter = createSecurityAttemptLimiter({ Collection, secret: 'synthetic-key-with-at-least-32-bytes', limit: 1, now: () => 1000000 });
  const consume = request => limiter.consume({ subject: customerSecurityNetworkSubject(request, configured), action: 'network.passkey.begin' });
  assert.equal(await consume(req('192.0.2.1')), true);
  const spoofed = req('192.0.2.1');
  spoofed.headers['x-forwarded-for'] = '192.0.2.99';
  assert.equal(await consume(spoofed), false);
  assert.equal(await consume(req('192.0.2.2')), true);
  assert.equal(await consume(req('not-an-ip')), false);
});
