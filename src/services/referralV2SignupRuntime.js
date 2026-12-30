'use strict';
const { createReferralInvitationMongo } = require('./newReferralInvitationMongo');
function referralV2SignupRuntime() {
  const { db } = require('../utils/mongoDb');
  if (db.readyState !== 1 || !db.db) throw new Error('Database unavailable');
  return createReferralInvitationMongo({ client: db.getClient(), programs: db.db.collection('referral_program_v2'),
    slots: db.db.collection('referral_slots_v2'), invitations: db.db.collection('referral_invitations_v2'),
    attributions: db.db.collection('referral_attributions_v2'), users: db.db.collection('users'), initializeCoverage: true,
    saleEpochs: db.db.collection('referral_sale_epochs_v2'), coverageControls: db.db.collection('referral_tracking_controls_v2') });
}
module.exports = { referralV2SignupRuntime };
