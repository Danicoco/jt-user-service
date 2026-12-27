// Not mounted on public routes. The caller must provide an independently
// verified client-network subject, shared limiter, safe mail adapter, and a
// readiness check that covers cross-service session-version enforcement.
function createCustomerRecoveryHandlers({ findUser, recovery, limiter, notify, onNotifyFailure, bcrypt, networkSubject, isReady }) {
  if (![findUser, notify, onNotifyFailure, networkSubject, isReady].every((v) => typeof v === 'function') || !recovery || !limiter || !bcrypt) {
    throw new TypeError('Recovery dependencies are required');
  }
  const emailOf = (value) => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? value.trim().toLowerCase() : null;
  const ready = (res) => {
    if (isReady() !== true) { res.status(503).json({ status: 'error', message: 'Recovery is unavailable' }); return false; }
    return true;
  };
  async function permitted(req, email, action) {
    const network = await networkSubject(req);
    if (typeof network !== 'string' || !network) return false;
    if (!(await limiter.consume({ subject: network, action: `network.${action}` }))) return false;
    return limiter.consume({ subject: email, action: `email.${action}` });
  }
  const unavailable = (res) => res.status(503).json({ status: 'error', message: 'Recovery is unavailable' });
  const invalid = (res) => res.status(400).json({ status: 'error', message: 'Invalid or expired recovery request' });
  const limited = (res) => res.status(429).json({ status: 'error', message: 'Please try again later' });

  async function begin(req, res) {
    if (!ready(res)) return;
    const email = emailOf(req.body?.email);
    if (!email) return invalid(res);
    try {
      if (!(await permitted(req, email, 'begin'))) return limited(res);
      const user = await findUser(email);
      if (user) {
        const challenge = await recovery.issue(user._id);
        if (challenge) {
          try { await notify(user, challenge.code); }
          catch (_) { try { onNotifyFailure(); } catch (_) {} }
        }
      }
      return res.status(200).json({ status: 'success', message: 'If the account is eligible, a code will be sent' });
    } catch (_) { return unavailable(res); }
  }

  async function verify(req, res) {
    if (!ready(res)) return;
    const email = emailOf(req.body?.email);
    if (!email || typeof req.body?.otp !== 'string') return invalid(res);
    try {
      if (!(await permitted(req, email, 'verify'))) return limited(res);
      const user = await findUser(email);
      const grant = user && await recovery.verify(user._id, req.body.otp);
      if (!grant) return invalid(res);
      return res.status(200).json({ status: 'success', data: { grant } });
    } catch (_) { return unavailable(res); }
  }

  async function complete(req, res) {
    if (!ready(res)) return;
    const email = emailOf(req.body?.email);
    const { grant, newPassword } = req.body || {};
    if (!email || typeof grant !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8 || Buffer.byteLength(newPassword, 'utf8') > 72) return invalid(res);
    try {
      if (!(await permitted(req, email, 'complete'))) return limited(res);
      const user = await findUser(email);
      if (!user) return invalid(res);
      const passwordHash = await bcrypt.hash(newPassword, 10);
      if (!(await recovery.complete(user._id, grant, passwordHash))) return invalid(res);
      return res.status(200).json({ status: 'success', message: 'Password updated' });
    } catch (_) { return unavailable(res); }
  }

  return { begin, verify, complete };
}

module.exports = { createCustomerRecoveryHandlers };
