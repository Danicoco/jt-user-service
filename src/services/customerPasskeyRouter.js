'use strict';

// Review-only router: the host must provide fully wired, independently
// authenticated handlers and shared rate limiting before enabling it. Mount
// before any general-purpose body parser so its size limit cannot be bypassed.
function createCustomerPasskeyRouter({ express, enabled = false, login, enrollment } = {}) {
  if (!express || typeof express.Router !== 'function' || typeof express.json !== 'function') {
    throw new TypeError('Express is required');
  }
  const router = express.Router();
  if (enabled !== true) return router;
  for (const [handler, methods] of [[login, ['begin', 'complete']],
    [enrollment, ['authorize', 'begin', 'complete']]]) {
    if (!handler || methods.some((name) => typeof handler[name] !== 'function')) {
      throw new TypeError('Passkey handlers are required');
    }
  }
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use((req, res, next) => {
    if (req.method === 'POST' && !req.is('application/json')) {
      return res.status(415).json({ message: 'JSON required' });
    }
    return next();
  });
  router.use(express.json({ limit: '64kb', strict: true }));
  router.post('/login/begin', login.begin);
  router.post('/login/complete', login.complete);
  router.post('/enrollment/authorize', enrollment.authorize);
  router.post('/enrollment/begin', enrollment.begin);
  router.post('/enrollment/complete', enrollment.complete);
  if (typeof enrollment.status === 'function') router.post('/enrollment/status', enrollment.status);
  router.use((err, _req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON' });
    return next(err);
  });
  return router;
}

module.exports = { createCustomerPasskeyRouter };
