// Unmounted review service. verifyPassword must use the real shared account
// attempt limiter; callers must supply server-verified authentication and apply
// independent network limits. No bearer token alone authorizes enrollment.
function createCustomerPasskeyEnrollment({ accounts, grants, verifyPassword, registrationFactory, now = () => Date.now() }) {
  if (typeof accounts?.isEligible !== 'function' || typeof grants?.issue !== 'function' ||
      typeof grants?.find !== 'function' || typeof grants?.consume !== 'function' ||
      typeof verifyPassword !== 'function' || typeof registrationFactory !== 'function') {
    throw new TypeError('Passkey enrollment dependencies required');
  }
  const validAuth = (auth) => typeof auth?.accountId === 'string' && auth.accountId.length > 0 &&
    Number.isSafeInteger(auth.sessionVersion) && auth.sessionVersion >= 0;
  const contextFor = (auth, grant) => ({ accountId: auth.accountId, sessionVersion: auth.sessionVersion,
    purpose: 'register', binding: grant, notificationEmail: auth.email });
  const registrationFor = (auth, grant, record) => registrationFactory({ authorize: async (ctx) =>
    ctx?.accountId === auth.accountId && ctx.sessionVersion === auth.sessionVersion &&
    ctx.purpose === 'register' && ctx.binding === grant && new Date(record.expiresAt).getTime() > now() });

  async function authorize(auth, password) {
    if (!validAuth(auth) || typeof password !== 'string' || password.length < 1 || password.length > 1024) return null;
    if (!await accounts.isEligible(auth.accountId, auth.sessionVersion)) return null;
    if (!await verifyPassword(auth.accountId, password)) return null;
    if (!await accounts.isEligible(auth.accountId, auth.sessionVersion)) return null;
    return grants.issue(auth);
  }
  async function begin(auth, grant, username) {
    if (!validAuth(auth)) return null;
    const record = await grants.find(grant, auth);
    if (!record || !await accounts.isEligible(auth.accountId, auth.sessionVersion)) return null;
    return registrationFor(auth, grant, record).begin(contextFor(auth, grant), username);
  }
  async function complete(auth, grant, ceremonyId, response) {
    if (!validAuth(auth)) return false;
    // Atomic consumption prevents parallel use of one password confirmation.
    const record = await grants.consume(grant, auth);
    if (!record || !await accounts.isEligible(auth.accountId, auth.sessionVersion)) return false;
    return registrationFor(auth, grant, record).complete(contextFor(auth, grant), ceremonyId, response);
  }
  return { authorize, begin, complete };
}
module.exports = { createCustomerPasskeyEnrollment };
