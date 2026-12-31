'use strict';
// Provisional review and complete writer-coverage modes are separate. Never
// advertise both at once or mark incomplete history as fully tracked.
function referralSignupMode(env = process.env) {
  if (env.NEW_REFERRAL_V2_ENABLED !== 'true') return 'disabled';
  const strict = env.REFERRAL_SIGNUP_COVERAGE_ENABLED === 'true';
  const provisional = env.REFERRAL_PROVISIONAL_MODE_ENABLED === 'true';
  if (strict === provisional) return 'disabled';
  return provisional ? 'provisional' : 'tracked';
}
module.exports = { referralSignupMode };
