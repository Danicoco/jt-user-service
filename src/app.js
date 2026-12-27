require('dotenv').config();  
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const cors = require("cors");
const fileUpload = require("express-fileupload");
const morganMiddleware = require("./utils/morgan");
const errorHandler = require("./utils/errorHandler");
const { jsonS } = require("./utils");
const validateRequiredEnvs = require("./utils/requiredEnvs");
const apiRoute = require("./routes/v1");
const { mountDocs } = require("./docs");
const buildApiSpec = require("./docs/spec");

const app = express();

// 1. Validate environment variables
validateRequiredEnvs();

app.set("trust proxy", true);

// API docs at /api-docs (mounted before helmet so its CSP doesn't block the UI)
mountDocs(app, buildApiSpec);

// Opt-in versioned recovery leaves existing clients on their current routes.
// Its strict parser must run before the general-purpose body parser below.
if (process.env.CUSTOMER_RECOVERY_V2_ENABLED === 'true') {
  const { createCustomerRecoveryRouter } = require('./services/customerRecoveryRouter');
  let handlers;
  try {
    const { createCustomerRecoveryV2Runtime } = require('./services/customerRecoveryV2Runtime');
    handlers = createCustomerRecoveryV2Runtime();
  } catch (_) { console.error('Customer recovery configuration unavailable'); }
  if (handlers) {
    app.use('/api/v1/auth/recovery-v2', helmet(), cors(), createCustomerRecoveryRouter({
      express, enabled: true, handlers,
    }));
  } else {
    app.use('/api/v1/auth/recovery-v2', (_req, res) =>
      res.status(503).set('Cache-Control', 'no-store').json({ message: 'Recovery is unavailable' }));
  }
}

// Passkey endpoints are off by default. A partial configuration fails closed
// for these endpoints without preventing unrelated production routes starting.
if (process.env.CUSTOMER_PASSKEY_ENABLED === 'true') {
  const path = '/api/v1/auth/passkeys';
  let handlers;
  const ready = process.env.ENFORCE_CUSTOMER_SESSION_VERSION === 'true' &&
    process.env.CUSTOMER_PASSKEY_CROSS_SERVICE_READY === 'true' &&
    process.env.CUSTOMER_PASSKEY_PROXY_LIMITS_REVIEWED === 'true' &&
    process.env.CUSTOMER_PASSKEY_ASSOCIATION_REVIEWED === 'true' &&
    process.env.CUSTOMER_PASSKEY_NOTIFICATIONS_REVIEWED === 'true';
  if (ready) {
    try {
      if (!process.env.ZEP_URL || !process.env.ZEP_TOKEN) throw new Error('Mail configuration required');
      const { createCustomerPasskeyRuntime } = require('./services/customerPasskeyRuntime');
      const Credential = require('./models/passkeyCredential');
      handlers = createCustomerPasskeyRuntime({
        env: process.env, library: require('@simplewebauthn/server'),
        jwt: require('jsonwebtoken'), bcrypt: require('bcryptjs'),
        User: require('./models/user').User,
        Challenge: require('./models/passkeyChallenge'), Credential,
        Grant: require('./models/customerPasskeyEnrollmentGrant'), Pending: require('./models/customerPasskeyPending'),
        Attempt: require('./models/accountSecurityAttempt'),
        checkWithLimit: require('./utils/attemptLimit').checkWithLimit,
        createToken: require('./http/controllers/user/authController').getToken,
      });
      const { SendMailClient } = require('zeptomail');
      const { createPasskeyEnrollmentNoticeWorker } = require('./services/passkeyEnrollmentNoticeWorker');
      const mail = new SendMailClient({ url: process.env.ZEP_URL, token: process.env.ZEP_TOKEN });
      app.locals.passkeyNoticeWorker = createPasskeyEnrollmentNoticeWorker({ Credential,
        send: (email) => mail.sendMail({ from: { address: 'noreply@jamestown.ng', name: 'Jamestown' },
          to: [{ email_address: { address: email } }], subject: 'A passkey was added to your Jamestown account',
          htmlbody: '<p>A passkey was added to your Jamestown account.</p><p>If this was not you, change your password and contact Jamestown support immediately.</p>' }),
        onFailure: () => console.error('Passkey enrollment notice delivery failed; retry scheduled'),
      });
    } catch (_) { handlers = undefined; delete app.locals.passkeyNoticeWorker; console.error('Customer passkey configuration unavailable'); }
  }
  if (!handlers) {
    app.use(path, (_req, res) => res.status(503).set('Cache-Control', 'no-store').json({ message: 'Passkey service unavailable' }));
  } else {
    const { createCustomerPasskeyRouter } = require('./services/customerPasskeyRouter');
    app.use(path, helmet(), cors(), createCustomerPasskeyRouter({ express, enabled: true, ...handlers }));
  }
}

// 2. Middleware stack
app.use(
  fileUpload({
    useTempFiles: true,
    tempFileDir: "/tmp/",
    limits: { fileSize: 5 * 1024 * 1024 },
  })
);

app.use(
  session({
    secret: "thisisasecretpasskey",
    saveUninitialized: true,
    resave: true,
  })
);

app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ limit: "5mb", extended: true }));

app.use(helmet());
app.use(cors());               
app.use(morganMiddleware); 

app.use("/api/v1/", apiRoute);

app.all("/", (req, res) =>
  jsonS(res, 200, `Online by ${new Date()} on ${req.app.get("env")} environment`, {})
);

app.use((req, res, next) => {
  const err = new Error(
    `${req.ip} tried to reach ${req.originalUrl}, but nothing matched.`
  );
  err.code = 404;
  err.isOperational = true;
  next(err);
});

app.use(errorHandler);

module.exports = app;
