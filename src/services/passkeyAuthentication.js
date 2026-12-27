// Unmounted authentication building block. The caller must derive context from
// a server-owned, short-lived pending login, apply rate limits and issue a token
// only after rechecking account state. No HTTP route currently uses this.
function createPasskeyAuthentication({ library, verifier, challenges, credentials, accounts, rpId }) {
  if (typeof library?.generateAuthenticationOptions !== 'function' ||
      typeof verifier?.authenticate !== 'function' ||
      typeof challenges?.issue !== 'function' || typeof challenges?.consume !== 'function' ||
      typeof credentials?.listActive !== 'function' || typeof credentials?.findActive !== 'function' ||
      typeof credentials?.compareAndSetCounter !== 'function' || typeof accounts?.isEligible !== 'function' ||
      typeof rpId !== 'string' || !rpId) throw new TypeError('Passkey authentication dependencies required');
  const validContext = (context) => context && context.purpose === 'authenticate' &&
    typeof context.accountId === 'string' && context.accountId.length > 0 &&
    typeof context.binding === 'string' && context.binding.length >= 32 &&
    Number.isSafeInteger(context.sessionVersion) && context.sessionVersion >= 0;

  async function begin(context) {
    if (!validContext(context)) return null;
    if (!await accounts.isEligible(context.accountId, context.sessionVersion)) return null;
    const registered = await credentials.listActive(context.accountId, context.sessionVersion);
    if (!registered.length) return null;
    const options = await library.generateAuthenticationOptions({
      rpID: rpId,
      userVerification: 'required',
      timeout: 120000,
      allowCredentials: registered.map(({ id, transports }) => ({ id, transports })),
    });
    const ceremonyId = await challenges.issue(context, options.challenge);
    return { ceremonyId, options };
  }

  async function complete(context, ceremonyId, response) {
    if (!validContext(context)) return null;
    const pending = await challenges.consume(ceremonyId, context);
    if (!pending || !response || typeof response.id !== 'string') return null;
    const credential = await credentials.findActive(context.accountId, response.id, context.sessionVersion);
    if (!credential || !Number.isSafeInteger(credential.counter) || credential.counter < 0) return null;
    const info = await verifier.authenticate(response, pending.challenge, credential);
    if (!info || !Number.isSafeInteger(info.newCounter) || info.newCounter < 0) return null;
    if ((credential.counter !== 0 || info.newCounter !== 0) && info.newCounter <= credential.counter) return null;
    if (!await accounts.isEligible(context.accountId, context.sessionVersion)) return null;
    // The repository must atomically compare the prior counter and active state.
    // WebAuthn permits authenticators that always report zero.
    if (!await credentials.compareAndSetCounter(context.accountId, credential.id, credential.counter, info.newCounter, context.sessionVersion)) return null;
    if (!await accounts.isEligible(context.accountId, context.sessionVersion)) return null;
    return { accountId: context.accountId, sessionVersion: context.sessionVersion };
  }
  return { begin, complete };
}

module.exports = { createPasskeyAuthentication };
