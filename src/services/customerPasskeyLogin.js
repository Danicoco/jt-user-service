// Unmounted orchestration. The HTTP caller must apply shared account and network
// limits, generic failures and HTTPS; issueSession must recheck account status
// and session version immediately before issuing a short-lived session.
function createCustomerPasskeyLogin({ findEligibleAccount, pending, passkeys, issueSession }) {
  if (typeof findEligibleAccount !== 'function' || typeof pending?.issue !== 'function' ||
      typeof pending?.consume !== 'function' || typeof passkeys?.begin !== 'function' ||
      typeof passkeys?.complete !== 'function' || typeof issueSession !== 'function') {
    throw new TypeError('Customer passkey login dependencies required');
  }

  async function begin(identifier) {
    if (typeof identifier !== 'string' || !identifier.trim() || identifier.length > 254) return null;
    const account = await findEligibleAccount(identifier.trim().toLowerCase());
    if (!account || typeof account.accountId !== 'string' || !account.accountId ||
        !Number.isSafeInteger(account.sessionVersion) || account.sessionVersion < 0) return null;
    const handle = await pending.issue(account.accountId, account.sessionVersion);
    const context = { accountId: account.accountId, sessionVersion: account.sessionVersion,
      purpose: 'authenticate', binding: handle };
    const ceremony = await passkeys.begin(context);
    if (!ceremony) return null;
    return { pending: handle, ceremonyId: ceremony.ceremonyId, options: ceremony.options };
  }

  async function complete(handle, ceremonyId, response) {
    const attempt = await pending.consume(handle);
    if (!attempt) return null;
    const context = { accountId: attempt.accountId, sessionVersion: attempt.sessionVersion,
      purpose: 'authenticate', binding: handle };
    const result = await passkeys.complete(context, ceremonyId, response);
    if (!result || result.accountId !== context.accountId || result.sessionVersion !== context.sessionVersion) return null;
    return issueSession(context.accountId, context.sessionVersion);
  }
  return { begin, complete };
}
module.exports = { createCustomerPasskeyLogin };
