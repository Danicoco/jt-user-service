const MAX_ATTEMPTS = 3;
const LOCK_MS = 30 * 60 * 1000; // 30 minutes

const LABELS = { password: "password", pin: "PIN", resetOtp: "OTP" };

const fieldsFor = (kind) => ({
  attempts: `${kind}Attempts`,
  lockedUntil: `${kind}LockedUntil`,
});

const lockedMessage = (kind, lockedUntil) => {
  const minutes = Math.max(1, Math.ceil((new Date(lockedUntil).getTime() - Date.now()) / 60000));
  return `Too many incorrect ${LABELS[kind]} attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
};

/**
 * Check a secret, locking it for LOCK_MS after MAX_ATTEMPTS consecutive failures.
 * The attempt is counted before the check, in one atomic update, so parallel
 * requests can't get extra guesses.
 *
 * @param {Object} model mongoose model with `<kind>Attempts` / `<kind>LockedUntil`
 * @param {string} id document id
 * @param {string} kind "password", "pin" or "resetOtp"
 * @param {() => boolean|Promise<boolean>} check
 * @returns {Promise<{ ok: boolean, locked?: boolean, message?: string }>}
 */
async function checkWithLimit(model, id, kind, check) {
  const { attempts, lockedUntil } = fieldsFor(kind);
  const now = new Date();

  const doc = await model
    .findOneAndUpdate(
      { _id: id, $or: [{ [lockedUntil]: null }, { [lockedUntil]: { $lte: now } }] },
      [
        {
          $set: {
            // a lock that has run out starts a fresh count
            [attempts]: {
              $cond: [
                { $ifNull: [`$${lockedUntil}`, false] },
                1,
                { $add: [{ $ifNull: [`$${attempts}`, 0] }, 1] },
              ],
            },
          },
        },
        {
          $set: {
            [lockedUntil]: {
              $cond: [
                { $gte: [`$${attempts}`, MAX_ATTEMPTS] },
                new Date(now.getTime() + LOCK_MS),
                null,
              ],
            },
          },
        },
      ],
      { new: true, timestamps: false },
    )
    .select(`+${attempts} +${lockedUntil}`)
    .lean();

  if (!doc) {
    const current = await model.findById(id).select(`+${lockedUntil}`).lean();
    return {
      ok: false,
      locked: true,
      message: lockedMessage(kind, current?.[lockedUntil] || now),
    };
  }

  if (await check()) {
    await model.updateOne({ _id: id }, clearAttempts(kind), { timestamps: false });
    return { ok: true };
  }

  return doc[lockedUntil]
    ? { ok: false, locked: true, message: lockedMessage(kind, doc[lockedUntil]) }
    : { ok: false, locked: false };
}

/** Update that resets the counter and lifts the lock. */
function clearAttempts(kind) {
  const { attempts, lockedUntil } = fieldsFor(kind);
  return { $set: { [attempts]: 0 }, $unset: { [lockedUntil]: "" } };
}

module.exports = { checkWithLimit, clearAttempts, MAX_ATTEMPTS, LOCK_MS };
