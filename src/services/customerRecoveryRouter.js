'use strict';

// Review-only: mount before any broader JSON parser and enable only after
// mail delivery, shared limits and cross-service session revocation are ready.
function createCustomerRecoveryRouter({ express, enabled = false, handlers } = {}) {
  if (!express || typeof express.Router !== 'function' || typeof express.json !== 'function') {
    throw new TypeError('Express is required');
  }
  const router = express.Router();
  if (enabled !== true) return router;
  if (!handlers || ['begin', 'verify', 'complete'].some((key) => typeof handlers[key] !== 'function')) {
    throw new TypeError('Recovery handlers are required');
  }
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.use((req, res, next) => {
    if (['POST', 'PATCH'].includes(req.method) && !req.is('application/json')) {
      return res.status(415).json({ status: 'error', message: 'JSON required' });
    }
    return next();
  });
  router.use(express.json({ limit: '16kb', strict: true }));
  router.post('/send/reset/password/otp', handlers.begin);
  router.post('/verify/otp', handlers.verify);
  router.patch('/reset/password', handlers.complete);
  router.use((err, _req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ status: 'error', message: 'Request too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ status: 'error', message: 'Invalid JSON' });
    return next(err);
  });
  return router;
}

module.exports = { createCustomerRecoveryRouter };
