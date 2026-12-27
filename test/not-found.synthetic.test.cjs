'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const notFound = require('../src/utils/notFoundHandler');
const errorHandler = require('../src/utils/errorHandler');

test('unknown routes return the existing 404 envelope without reflecting request details', () => {
  const req = { ip: '203.0.113.8', originalUrl: '/missing?synthetic=sensitive' };
  let error;
  notFound(req, {}, value => { error = value; });
  let status;
  let body;
  const res = { status(value) { status = value; return this; }, json(value) { body = value; } };
  errorHandler(error, req, res, () => {});
  assert.equal(status, 404);
  assert.deepEqual(body, { status: 'error', message: 'Route not found', data: {} });
  assert.doesNotMatch(JSON.stringify(body), /203\.0\.113\.8|sensitive|missing/);
});
