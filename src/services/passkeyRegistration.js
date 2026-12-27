// Unmounted registration building block. The caller must independently verify
// enrollment authorization and supply an unguessable server-owned binding.
// A valid old bearer session alone must not authorize administrator enrollment.
function createPasskeyRegistration({ library, verifier, challenges, credentials, accounts, authorize, rpId }) {
  if (typeof library?.generateRegistrationOptions !== 'function' || typeof verifier?.register !== 'function' ||
      typeof challenges?.issue !== 'function' || typeof challenges?.consume !== 'function' ||
      typeof credentials?.listActive !== 'function' || typeof credentials?.register !== 'function' ||
      typeof accounts?.isEligible !== 'function' || typeof authorize !== 'function' || typeof rpId !== 'string' || !rpId) {
    throw new TypeError('Passkey registration dependencies required');
  }

  async function eligible(context) {
    return !!context && context.purpose === 'register' && typeof context.binding === 'string' && context.binding.length >= 32 &&
      Number.isSafeInteger(context.sessionVersion) && context.sessionVersion >= 0 &&
      typeof context.accountId === 'string' && Buffer.byteLength(context.accountId) <= 64 &&
      context.accountId.length > 0 && await accounts.isEligible(context.accountId, context.sessionVersion) && await authorize(context);
  }

  async function begin(context, username) {
    if (!await eligible(context) || typeof username !== 'string' || !username.trim() || username.length > 254) return null;
    const existing = await credentials.listActive(context.accountId, context.sessionVersion);
    const options = await library.generateRegistrationOptions({ rpName: 'Jamestown', rpID: rpId,
      userID: Buffer.from(context.accountId, 'utf8'), userName: username, timeout: 120000,
      attestationType: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: existing.map(({ id, transports }) => ({ id, transports })) });
    const ceremonyId = await challenges.issue(context, options.challenge);
    return { ceremonyId, options };
  }

  async function complete(context, ceremonyId, response) {
    if (!context || context.purpose !== 'register') return false;
    const pending = await challenges.consume(ceremonyId, context);
    if (!pending || !await eligible(context)) return false;
    const info = await verifier.register(response, pending.challenge);
    if (!info?.credential || !await eligible(context)) return false;
    // The repository must enforce uniqueness and reject duplicate credentials.
    await credentials.register(context.accountId, info.credential, context.sessionVersion, context.notificationEmail);
    return true;
  }
  return { begin, complete };
}
module.exports = { createPasskeyRegistration };
