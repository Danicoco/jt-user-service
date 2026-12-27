const crypto = require('node:crypto');

// Unmounted review boundary. It requires an independent, shared network limiter
// and bounded JSON parsing at the route. Enrollment and production wiring are
// deliberately not supplied here.
function createCustomerPasskeyHttp({ login, library, rpId, limiter }) {
  if (typeof login?.begin !== 'function' || typeof login?.complete !== 'function' ||
      typeof library?.generateAuthenticationOptions !== 'function' ||
      typeof limiter?.consume !== 'function' || typeof rpId !== 'string' || !rpId) {
    throw new TypeError('Passkey HTTP dependencies required');
  }
  const opaque = () => crypto.randomBytes(32).toString('base64url');
  const handlePattern = /^[A-Za-z0-9_-]{43}$/;
  const noStore = (res) => { res.set('Cache-Control', 'no-store'); };
  const failed = (res) => res.status(401).json({ message: 'Unable to sign in with a passkey' });

  async function begin(req, res) {
    noStore(res);
    const email = req.body?.email;
    if (typeof email !== 'string' || !email.trim() || email.length > 254) return res.status(400).json({ message: 'Invalid request' });
    try {
      if (!await limiter.consume(req, 'passkey.begin')) return res.status(429).json({ message: 'Please try again later' });
      const attempt = await login.begin(email);
      // Unknown or ineligible accounts get an equally shaped decoy challenge.
      // An empty allow list prevents exposing enrolled credential identifiers.
      const options = attempt?.options || await library.generateAuthenticationOptions({
        rpID: rpId, userVerification: 'required', timeout: 120000, allowCredentials: [],
      });
      if (!options || typeof options.challenge !== 'string' || options.rpId !== rpId || options.userVerification !== 'required') {
        throw new Error('Invalid authentication options');
      }
      if (attempt && (!handlePattern.test(attempt.pending || '') || !handlePattern.test(attempt.ceremonyId || ''))) {
        throw new Error('Invalid pending authentication');
      }
      return res.status(200).json({ pending: attempt?.pending || opaque(),
        ceremonyId: attempt?.ceremonyId || opaque(), options: { ...options, allowCredentials: [] } });
    } catch (_) {
      return res.status(503).json({ message: 'Passkey sign-in is unavailable' });
    }
  }

  async function complete(req, res) {
    noStore(res);
    const { pending, ceremonyId, response } = req.body || {};
    try {
      if (!await limiter.consume(req, 'passkey.complete')) return res.status(429).json({ message: 'Please try again later' });
      if (typeof pending !== 'string' || !handlePattern.test(pending) ||
          typeof ceremonyId !== 'string' || !handlePattern.test(ceremonyId) ||
          !response || typeof response !== 'object' || Array.isArray(response)) return failed(res);
      const session = await login.complete(pending, ceremonyId, response);
      if (!session) return failed(res);
      return res.status(200).json({ status: 'success', data: session });
    } catch (_) {
      return failed(res);
    }
  }
  return { begin, complete };
}

module.exports = { createCustomerPasskeyHttp };
