'use strict';
const { createHash, randomBytes } = require('node:crypto');
const terms = require('./newReferralTerms');
const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const tokenDigest = token => createHash('sha256').update(token, 'utf8').digest('hex');

// Local candidate, not an HTTP endpoint. The issuing route must authenticate
// the referrer. Signup must use claimAndCreateUser so account creation and
// attribution commit together, and must exclude v2 signups from legacy sync.
function createReferralInvitationMongo({ client, programs, slots, invitations, attributions, users, saleEpochs, coverageControls, initializeCoverage = false, now = () => new Date() }) {
  if (!client || !programs || !slots || !invitations || !attributions || !users || typeof now !== 'function') throw new TypeError('Referral storage configuration required');
  if (initializeCoverage && (!saleEpochs || !coverageControls)) throw new TypeError('Tracked signup storage required');
  async function run(work) {
    const session = client.startSession();
    try { let result; await session.withTransaction(async () => { result = await work(session); }); return result; }
    finally { await session.endSession(); }
  }
  const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
  async function guardProgram(session, current) {
    if (!(current instanceof Date) || !Number.isFinite(current.getTime())) throw new TypeError('Invalid server time');
    const p = await programs.findOne({ _id: 'bread-v1', enabled: true }, { session });
    if (!p || !(p.startedAt instanceof Date) || !Number.isFinite(p.startedAt.getTime()) || p.startedAt > current) return 'disabled';
    if (!Number.isSafeInteger(p.budgetKobo) || !Number.isSafeInteger(p.spentKobo) || p.spentKobo < 0 || p.budgetKobo < p.spentKobo) throw new Error('Invalid program budget');
    if (p.budgetKobo - p.spentKobo < terms.totalRewardKobo) return 'budget_exhausted';
    const guarded = await programs.updateOne({ _id: p._id, enabled: true, startedAt: p.startedAt }, { $inc: { invitationGuard: 1 } }, { session });
    if (guarded.modifiedCount !== 1) throw new Error('Program changed concurrently');
    return 'enabled';
  }
  return {
    async issue({ referrerId, slotNumber }) {
      if (!validId(referrerId) || !Number.isInteger(slotNumber) || slotNumber < 1 || slotNumber > 5) throw new TypeError('Invalid invitation request');
      const token = randomBytes(32).toString('hex');
      const invitationId = tokenDigest(token), slotId = digest('bread-v1', referrerId, slotNumber);
      return run(async session => {
        const current = now();
        const availability = await guardProgram(session, current);
        if (availability !== 'enabled') return { status: availability };
        const existing = await slots.findOne({ _id: slotId }, { session });
        if (existing && existing.status !== 'expired') return { status: 'unavailable' };
        const next = { _id: slotId, referrerId, slotNumber, status: 'issued', invitationId, invitedAt: current };
        if (existing) {
          const updated = await slots.replaceOne({ _id: slotId, status: 'expired', friendId: existing.friendId }, next, { session });
          if (updated.modifiedCount !== 1) throw new Error('Slot changed concurrently');
        } else await slots.insertOne(next, { session });
        await invitations.insertOne({ _id: invitationId, referrerId, slotNumber, slotId, status: 'issued', createdAt: current }, { session });
        return { status: 'issued', token };
      });
    },
    async claimAndCreateUser({ token, friendId, insertUser }) {
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || !validId(friendId) || typeof insertUser !== 'function') throw new TypeError('Invalid claim');
      const invitationId = tokenDigest(token), friendKey = digest('bread-v1', friendId);
      return run(async session => {
        const current = now();
        const invite = await invitations.findOne({ _id: invitationId, status: 'issued' }, { session });
        if (!invite || invite.referrerId === friendId) return { status: 'unavailable' };
        const availability = await guardProgram(session, current);
        if (availability !== 'enabled') return { status: availability };
        if (await attributions.findOne({ _id: friendKey }, { session })) return { status: 'already_attributed' };
        const slot = await slots.findOne({ _id: invite.slotId, status: 'issued', invitationId }, { session });
        if (!slot || slot.referrerId !== invite.referrerId || slot.slotNumber !== invite.slotNumber ||
            !(invite.createdAt instanceof Date) || invite.createdAt > current) return { status: 'unavailable' };
        if (initializeCoverage) {
          // This operator-controlled record is only enabled after every sale
          // and refund writer is verified. Never infer coverage from uptime.
          const ready = await coverageControls.findOne({ _id: 'writers', enabled: true, version: 'all-sales-v1' }, { session });
          if (!ready) return { status: 'tracking_unavailable' };
          const guarded = await coverageControls.updateOne({ _id: 'writers', enabled: true, version: 'all-sales-v1' },
            { $inc: { signupGuard: 1 } }, { session });
          if (guarded.modifiedCount !== 1) throw new Error('Tracking controls changed concurrently');
        }
        const user = await insertUser({ session, friendId, signedUpAt: current });
        // Legacy rewards select users with referredBy set. A v2 signup must
        // never enter that cohort or it could earn under both sets of terms.
        const savedUser = await users.findOne({ _id: friendId }, { session });
        if (!user || String(user._id) !== friendId || !savedUser || savedUser.referredBy != null) throw new Error('Account creation did not match referral');
        if (initializeCoverage) await saleEpochs.insertOne({ _id: friendId, coverage: 'all-sales-v1', coverageStart: current, revision: 0 }, { session });
        const claimed = await invitations.updateOne({ _id: invitationId, status: 'issued' }, { $set: { status: 'claimed', friendId, claimedAt: current } }, { session });
        const reserved = await slots.updateOne({ _id: invite.slotId, status: 'issued', invitationId },
          { $set: { status: 'pending', friendId, signupAt: current, deadline: new Date(current.getTime() + 30 * 86400000) } }, { session });
        if (claimed.modifiedCount !== 1 || reserved.modifiedCount !== 1) throw new Error('Invitation changed concurrently');
        await attributions.insertOne({ _id: friendKey, referrerId: invite.referrerId, friendId, slotNumber: invite.slotNumber,
          signupAt: current, createdAt: current, invitationId }, { session });
        return { status: 'claimed' };
      });
    },
    async cancel({ referrerId, slotNumber }) {
      if (!validId(referrerId) || !Number.isInteger(slotNumber) || slotNumber < 1 || slotNumber > 5) throw new TypeError('Invalid invitation');
      const slotId = digest('bread-v1', referrerId, slotNumber);
      return run(async session => {
        const slot = await slots.findOne({ _id: slotId, referrerId, slotNumber, status: 'issued' }, { session });
        if (!slot) return { status: 'unavailable' };
        const changed = await slots.updateOne({ _id: slotId, referrerId, status: 'issued', invitationId: slot.invitationId },
          { $set: { status: 'expired' } }, { session });
        const revoked = await invitations.updateOne({ _id: slot.invitationId, referrerId, status: 'issued' },
          { $set: { status: 'revoked' } }, { session });
        if (changed.modifiedCount !== 1 || revoked.modifiedCount !== 1) throw new Error('Invitation changed concurrently');
        return { status: 'cancelled' };
      });
    },
  };
}
module.exports = { createReferralInvitationMongo };
