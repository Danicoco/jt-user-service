// Unmounted adapter for enrollment step-up. It reuses the existing password
// attempt limiter and never accepts an already-issued bearer token as proof.
function createCustomerPasskeyPasswordVerifier({ User, bcrypt, checkWithLimit }) {
  if (!User || typeof bcrypt?.compare !== 'function' || typeof checkWithLimit !== 'function') {
    throw new TypeError('Password verifier dependencies required');
  }
  return async function verifyPassword(accountId, password) {
    if (typeof accountId !== 'string' || !accountId || typeof password !== 'string' || !password || password.length > 1024) return false;
    const user = await User.findById(accountId).select('+password').lean();
    if (!user || typeof user.password !== 'string' || !user.password) return false;
    const result = await checkWithLimit(User, user._id, 'password', () => bcrypt.compare(password, user.password));
    return result?.ok === true && result.locked !== true;
  };
}
module.exports = { createCustomerPasskeyPasswordVerifier };
