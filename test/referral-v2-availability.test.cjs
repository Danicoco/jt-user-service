'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const routes = [];
const router = Object.fromEntries(['get', 'post', 'patch'].map(method => [method, (path, ...handlers) => routes.push({ method, path, handlers })]));
const original = Module._load;
try {
  Module._load = function(request, parent, isMain) {
    if (parent?.filename.endsWith('/routes/v1/auth.js')) {
      if (request === 'express') return { Router: () => router };
      if (request === '../../http/controllers/user') return { AuthController: {} };
      if (request === '../../middlewares/ambassadorAuth/authMiddleware') return () => {};
    }
    return original.apply(this, arguments);
  };
  require('../src/routes/v1/auth');
} finally { Module._load = original; }
test('invitation availability is uncached and requires both rollout flags', t => {
  const flags = ['NEW_REFERRAL_V2_ENABLED', 'REFERRAL_SIGNUP_COVERAGE_ENABLED', 'REFERRAL_PROVISIONAL_MODE_ENABLED'];
  const previous = flags.map(key => process.env[key]);
  t.after(() => flags.forEach((key, i) => { if (previous[i] == null) delete process.env[key]; else process.env[key] = previous[i]; }));
  const route = routes.find(item => item.path === '/referral-v2/availability');
  assert.equal(route.method, 'get');
  const response = () => ({ set(k, v) { this.headers = { [k]: v }; return this; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
  flags.forEach(key => delete process.env[key]);
  let res = response(); route.handlers[0]({}, res);
  assert.equal(res.headers['Cache-Control'], 'no-store'); assert.equal(res.body.data.available, false);
  process.env.NEW_REFERRAL_V2_ENABLED = 'true';
  res = response(); route.handlers[0]({}, res); assert.equal(res.body.data.available, false);
  process.env.REFERRAL_SIGNUP_COVERAGE_ENABLED = 'true';
  res = response(); route.handlers[0]({}, res); assert.equal(res.body.data.available, true);
  process.env.REFERRAL_PROVISIONAL_MODE_ENABLED = 'true';
  res = response(); route.handlers[0]({}, res); assert.equal(res.body.data.available, false);
  delete process.env.REFERRAL_SIGNUP_COVERAGE_ENABLED;
  res = response(); route.handlers[0]({}, res); assert.equal(res.body.data.available, true);
});
