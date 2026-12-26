const { User } = require("../../../models/user");
const { jsonS, jsonFailed } = require("../../../utils");
const bcrypt = require("bcryptjs");
const { searchUsers } = require("../../../services/userService");
const resendTemplate = require("../../../utils/emails/resend-notification");
const { SendEmail } = require("../../../utils/emails/zeptomail");
const { sendPush } = require("../../../services/pushService");
const { recordDevice } = require("../../../services/snapCapiService");
// const Notification = require("../../../models/notification"); // would come back to this when notification service is availble

const Controller = {
  getProfile: async (req, res) => {
    const { id } = req.user;
    try {
      const profile = await User.findOne({ _id: id }).select(
        "-otp -otpExpires -token -fcmTokens -fcmDevices",
      );
      return jsonS(res, 200, "success", profile, {});
    } catch (error) {
      console.error(error);
      return jsonFailed(res, null, "Internal Server Error", 500);
    }
  },
  requestDeleteProfile: async (req, res) => {
    const { email } = req.body;
    try {
      const user = await User.findOne({ email });
      if (!user) return jsonFailed(res, null, "Account has been deleted");
      const otp = Math.floor(100000 + Math.random() * 900000).toString();
      await User.updateOne({ otp });
      const subject = "Delete Account";
      const text = `You requested to delete your account. Kindly use the otp ${otp} to complete your request. Kindly note that this will expire in 30 minutes. Cheers!`;
      SendEmail(user, subject, resendTemplate(user.firstName, text));
      return jsonS(res, 200, "success", null, {});
    } catch (error) {
      console.error(error);
      return jsonFailed(res, null, "Internal Server Error", 500);
    }
  },
  deleteProfile: async (req, res) => {
    const { email, otp } = req.body;
    try {
      const user = await User.findOne({ email });
      if (!user) return jsonFailed(res, null, "Account has been deleted");
      if (user.otp !== otp) return jsonFailed(res, null, "Invalid OTP sent");
      await User.deleteOne({ _id: id });
      return jsonS(res, 200, "success", null, {});
    } catch (error) {
      console.error(error);
      return jsonFailed(res, null, "Internal Server Error", 500);
    }
  },

  searchUser: async (req, res) => {
    const raw = req.query.query;
    if (!raw) {
      return jsonFailed(res, {}, "Search query is required", 400);
    }

    try {
      const results = await searchUsers(raw);

      if (results.length === 0) {
        return jsonFailed(res, {}, "No users found matching your query", 404);
      }

      return jsonS(res, 200, "Users found", results);
    } catch (err) {
      console.error("Error searching users:", err);
      return jsonFailed(res, {}, "Internal server error", 500);
    }
  },

  updateFcmToken: async (req, res) => {
    const { id } = req.user;
    const { fcmToken } = req.body;
    const platform = ["android", "ios", "web"].includes(req.body.platform)
      ? req.body.platform
      : "unknown";

    if (!fcmToken) {
      return jsonFailed(res, {}, "FCM token is required", 400);
    }

    try {
      const user = await User.findById(id);
      if (!user) {
        return jsonFailed(res, {}, "User not found", 404);
      }

      // a token belongs to one device; detach it from any other account first
      await User.updateMany(
        { _id: { $ne: id } },
        { $pull: { fcmTokens: fcmToken, fcmDevices: { token: fcmToken } } },
      );
      await User.updateOne(
        { _id: id },
        {
          $addToSet: { fcmTokens: fcmToken },
          $pull: { fcmDevices: { token: fcmToken } },
        },
      );
      await User.updateOne(
        { _id: id },
        { $push: { fcmDevices: { token: fcmToken, platform, updatedAt: new Date() } } },
      );

      // ad attribution: the app also sends its device details here on launch
      recordDevice(id, req);

      return jsonS(res, 200, "FCM token updated successfully");
    } catch (error) {
      console.error("Error updating FCM token:", error);
      return jsonFailed(res, {}, "Internal Server Error", 500);
    }
  },

  removeFcmToken: async (req, res) => {
    const { id } = req.user;
    const { fcmToken } = req.body;

    if (!fcmToken) {
      return jsonFailed(res, {}, "FCM token is required", 400);
    }

    try {
      const result = await User.updateOne(
        { _id: id },
        { $pull: { fcmTokens: fcmToken, fcmDevices: { token: fcmToken } } },
      );
      if (!result.matchedCount) {
        return jsonFailed(res, {}, "User not found", 404);
      }

      return jsonS(res, 200, "FCM token removed successfully");
    } catch (error) {
      console.error("Error removing FCM token:", error);
      return jsonFailed(res, {}, "Internal Server Error", 500);
    }
  },

  // sends a push to the caller's own devices only, so the app can check its
  // FCM setup end to end
  testPush: async (req, res) => {
    const { id } = req.user;
    const { title = "Test notification", body = "Push notifications are working.", data } = req.body || {};

    try {
      const result = await sendPush({
        userIds: [String(id)],
        title: String(title),
        body: String(body),
        data: { type: "test", ...(data && typeof data === "object" ? data : {}) },
      });

      if (result.skipped) {
        return jsonFailed(res, result, "Push is not configured on the server (FIREBASE_SERVICE_ACCOUNT missing)", 503);
      }
      if (!result.targeted) {
        return jsonFailed(res, result, "No FCM token registered for this account", 404);
      }
      return jsonS(res, 200, result.success ? "Test push sent" : "Test push failed for all devices", result);
    } catch (error) {
      console.error("Error sending test push:", error);
      return jsonFailed(res, {}, "Internal Server Error", 500);
    }
  },
  updateUserDelivery: async (req, res) => {
    const { id } = req.user;

    try {
      const user = await User.findById(id);
      if (!user) {
        return jsonFailed(res, {}, "User not found", 404);
      }

      await User.updateOne({ _id: user._id }, { deliveryAddress: req.body });

      return jsonS(res, 200, "Delivery address updated successfully");
    } catch (error) {
      console.error("Error updating Deliver address:", error);
      return jsonFailed(res, {}, "Internal Server Error", 500);
    }
  },

  updateNotificationSettings: async (req, res) => {
    const { id } = req.user;

    try {
      const user = await User.findById(id);
      if (!user) {
        return jsonFailed(res, {}, "User not found", 404);
      }

      await User.updateOne({ _id: user._id }, { notification: req.body });

      return jsonS(res, 200, "Delivery address updated successfully");
    } catch (error) {
      console.error("Error updating Deliver address:", error);
      return jsonFailed(res, {}, "Internal Server Error", 500);
    }
  },

  getUserLevel: async (req, res) => {
    const user = await User.findById(req.user.id);
    return jsonS(res, 200, "User level fetched", {
      level: user.level,
      totalTransacted: user.totalTransacted,
    });
  },

  getUserId: async (req, res) => {
    try {
      const u = await User.findById(req.params.id)
        .select("_id firstName lastName email phoneNumber createdAt")
        .lean();
      if (!u) return res.status(404).json({ error: "Not found" });
      res.json(u);
    } catch (e) {
      console.error("internal get user error:", e);
      res.status(500).json({ error: "internal error" });
    }
  },

  getUserByEmail: async (req, res) => {
    try {
      const email = String(req.query.email || "").trim().toLowerCase();
      if (!email) return res.status(400).json({ error: "email required" });
      const u = await User.findOne({ email, isDeleted: { $ne: true } })
        .select("_id firstName lastName email phoneNumber createdAt")
        .lean();
      if (!u) return res.status(404).json({ error: "Not found" });
      res.json(u);
    } catch (e) {
      console.error("internal get user by email error:", e);
      res.status(500).json({ error: "internal error" });
    }
  },

  //this is a temporary method to batch lookup for populatin sender and reeivers details.
  batchLookup: async (req, res) => {
    try {
      const ids = Array.from(new Set((req.body.ids || []).map(String))).filter(
        Boolean,
      );
      if (!ids.length) return res.status(400).json({ error: "ids required" });

      const users = await User.find({ _id: { $in: ids } })
        .select("_id firstName lastName email phoneNumber createdAt isActive isDeleted duplicateBvnFlag")
        .lean();

      const map = {};
      for (const u of users) map[String(u._id)] = u;
      res.json({ users: map });
    } catch (e) {
      console.error("internal batch users error:", e);
      res.status(500).json({ error: "internal error" });
    }
  },

  userCount: async (req, res) => {
    try {
      const total = await User.countDocuments({ isDeleted: { $ne: true } });
      const referrals = await User.countDocuments({
        referredBy: { $ne: null },
      });
      return jsonS(res, 200, "OK", { count: total, referrals });
    } catch (e) {
      console.error("users.count error:", e);
      return jsonFailed(res, {}, "Error", 500);
    }
  },

  //TODO: method to get users notification
};
module.exports = Controller;
