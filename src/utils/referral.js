function extractReferralCode(req) {
  const bodyCode  = req.body?.referralCode; 
  const queryCode = req.query?.ref;                                     

  const code = (bodyCode ?? queryCode ?? '').toString().trim().toUpperCase();
 return /^[A-Z0-9]{8}$/.test(code) ? code : null;
}

// New invitation tokens are deliberately separate from the eight-character
// legacy referral code. This parser alone does not activate the new program.
function extractBreadInvitationToken(req) {
  const value = req.body?.referralCode ?? req.query?.ref;
  if (typeof value !== 'string') return null;
  const token = value.trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(token) ? token : null;
}

module.exports = { extractReferralCode, extractBreadInvitationToken };
