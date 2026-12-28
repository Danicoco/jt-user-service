// Unmounted review boundary. The authentication resolver must independently
// validate the bearer token, account and session version and obtain the email
// from trusted server state. Enforce small JSON bodies, HTTPS and log redaction
// before mounting these handlers.
function createCustomerPasskeyEnrollmentHttp({ enrollment, resolveAuthentication, limiter, hasActivePasskey }) {
  if (typeof enrollment?.authorize !== 'function' || typeof enrollment?.begin !== 'function' ||
      typeof enrollment?.complete !== 'function' || typeof resolveAuthentication !== 'function' ||
      typeof limiter?.consume !== 'function') throw new TypeError('Enrollment HTTP dependencies required');
  const handlePattern = /^[A-Za-z0-9_-]{43}$/;
  const noStore = (res) => res.set('Cache-Control', 'no-store');
  const denied = (res) => res.status(401).json({ message: 'Unable to enroll passkey' });
  const readAuth = async (req) => {
    const auth = await resolveAuthentication(req);
    if (!auth || typeof auth.accountId !== 'string' || !auth.accountId ||
        !Number.isSafeInteger(auth.sessionVersion) || auth.sessionVersion < 0 ||
        typeof auth.email !== 'string' || !auth.email.trim() || auth.email.length > 254) return null;
    return auth;
  };

  async function status(req, res) {
    noStore(res);
    try {
      if (!await limiter.consume(req, 'passkey.enrollment.status')) return res.status(429).json({ message: 'Please try again later' });
      const auth = await readAuth(req);
      if (!auth || typeof hasActivePasskey !== 'function') return denied(res);
      const active = await hasActivePasskey(auth.accountId, auth.sessionVersion);
      if (typeof active !== 'boolean') throw new TypeError('Invalid passkey status');
      return res.status(200).json({ active });
    } catch (_) { return res.status(503).json({ message: 'Passkey status unavailable' }); }
  }

  async function authorize(req, res) {
    noStore(res);
    try {
      if (!await limiter.consume(req, 'passkey.enrollment.authorize')) return res.status(429).json({ message: 'Please try again later' });
      const auth = await readAuth(req);
      const password = req.body?.password;
      if (!auth || typeof password !== 'string' || !password || password.length > 1024) return denied(res);
      const grant = await enrollment.authorize(auth, password);
      if (typeof grant !== 'string' || !handlePattern.test(grant)) return denied(res);
      return res.status(200).json({ grant });
    } catch (_) { return denied(res); }
  }

  async function begin(req, res) {
    noStore(res);
    try {
      if (!await limiter.consume(req, 'passkey.enrollment.begin')) return res.status(429).json({ message: 'Please try again later' });
      const auth = await readAuth(req);
      const grant = req.body?.grant;
      if (!auth || typeof grant !== 'string' || !handlePattern.test(grant)) return denied(res);
      const result = await enrollment.begin(auth, grant, auth.email);
      if (!result || typeof result.ceremonyId !== 'string' || !handlePattern.test(result.ceremonyId) ||
          !result.options || typeof result.options !== 'object') return denied(res);
      return res.status(200).json({ ceremonyId: result.ceremonyId, options: result.options });
    } catch (_) { return denied(res); }
  }

  async function complete(req, res) {
    noStore(res);
    try {
      if (!await limiter.consume(req, 'passkey.enrollment.complete')) return res.status(429).json({ message: 'Please try again later' });
      const auth = await readAuth(req);
      const { grant, ceremonyId, response } = req.body || {};
      if (!auth || typeof grant !== 'string' || !handlePattern.test(grant) ||
          typeof ceremonyId !== 'string' || !handlePattern.test(ceremonyId) ||
          !response || typeof response !== 'object' || Array.isArray(response)) return denied(res);
      if (!await enrollment.complete(auth, grant, ceremonyId, response)) return denied(res);
      return res.status(200).json({ status: 'success' });
    } catch (_) { return denied(res); }
  }
  return { authorize, begin, complete, status };
}

module.exports = { createCustomerPasskeyEnrollmentHttp };
