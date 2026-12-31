const express = require("express");
const { AuthController } = require("../../http/controllers/user");
const auth = require("../../middlewares/ambassadorAuth/authMiddleware");
const { referralSignupMode } = require('../../services/referralSignupMode');

const router = express.Router();

// The client checks this before submitting a new-style invitation. Older
// servers do not expose the route, so clients must treat 404 as unavailable.
router.get('/referral-v2/availability', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.status(200).json({ status: 'success', data: {
    available: referralSignupMode() !== 'disabled',
  } });
});

router.post("/signup", AuthController.signUp);
router.post("/verify/phone-number", AuthController.verifyPhoneNumber);
router.post("/phone/send-otp", AuthController.sendPhoneOtp);
router.post("/phone/verify", AuthController.verifyPhoneOtp);
router.post("/login", AuthController.login);
router.post("/resend/otp", AuthController.resendOtp);
router.post("/send/reset/password/otp", AuthController.sendResetPasswordOtp);
router.post("/verify/otp", AuthController.verifyOtp);
router.patch("/reset/password", AuthController.resetPassword);
router.patch("/pin/create", auth, AuthController.createPin);
router.patch("/reset-pin", auth, AuthController.resetPin);
router.get("/has-pin", auth, AuthController.hasPin);

module.exports = {
  baseUrl: "/auth",
  router,
};
