// Verification is deliberately separate from session issuance and enrollment.
// Callers must first atomically consume a matching server-owned challenge and
// must recheck account state and persist the returned credential/counter before
// creating a session. No route imports this module yet.
function createPasskeyVerifier({ library, rpId, allowedOrigins }) {
  if (!library || typeof library.verifyAuthenticationResponse !== 'function' ||
      typeof library.verifyRegistrationResponse !== 'function') throw new TypeError('WebAuthn verifier required');
  if (typeof rpId !== 'string' || !/^(?=.{1,253}$)[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?)+$/.test(rpId)) throw new TypeError('Explicit relying-party domain required');
  if (!Array.isArray(allowedOrigins) || !allowedOrigins.length || !allowedOrigins.every((origin) => {
    if (typeof origin !== 'string') return false;
    if (/^android:apk-key-hash:[A-Za-z0-9_-]{43}$/.test(origin)) return true;
    try {
      const url = new URL(origin);
      return url.protocol === 'https:' && url.origin === origin &&
        (url.hostname === rpId || url.hostname.endsWith(`.${rpId}`));
    } catch (_) { return false; }
  })) throw new TypeError('Explicit trusted origins required');
  const origins = [...new Set(allowedOrigins)];

  async function register(response, challenge) {
    if (!response || typeof challenge !== 'string' || !challenge) return null;
    try {
      const result = await library.verifyRegistrationResponse({ response, expectedChallenge: challenge,
        expectedOrigin: origins, expectedRPID: rpId, requireUserVerification: true });
      return result?.verified === true && result.registrationInfo?.userVerified === true ? result.registrationInfo : null;
    } catch (_) { return null; }
  }

  async function authenticate(response, challenge, credential) {
    if (!response || typeof challenge !== 'string' || !challenge || !credential ||
        typeof credential.id !== 'string' || response.id !== credential.id) return null;
    try {
      const result = await library.verifyAuthenticationResponse({ response, expectedChallenge: challenge,
        expectedOrigin: origins, expectedRPID: rpId, credential, requireUserVerification: true });
      const info = result?.authenticationInfo;
      return result?.verified === true && info?.userVerified === true && info.credentialID === credential.id ? info : null;
    } catch (_) { return null; }
  }
  return { register, authenticate };
}

module.exports = { createPasskeyVerifier };
