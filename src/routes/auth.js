'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../db');
const config = require('../config');
const { asyncHandler, errors } = require('../errors');
const {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} = require('../validation');
const {
  hashPassword,
  verifyPassword,
  dummyOtpCompare,
  createSession,
  destroySessionByToken,
  destroyAllSessionsForUser,
  createPasswordResetCode,
  verifyPasswordResetCode,
  consumePasswordResetCode,
  invalidatePasswordResetCodes,
  createEmailVerificationCode,
  verifyEmailVerificationCode,
  consumeEmailVerificationCode,
  invalidateEmailVerificationCodes,
  setSessionCookie,
  clearSessionCookie,
  publicUser,
} = require('../services/auth');
const { ACTIONS, appendAudit } = require('../services/audit');
const { sendPasswordResetEmail, sendVerificationEmail } = require('../services/mailer');

function appUrl(pathname) {
  const base = (config.appOrigin || '').replace(/\/+$/, '');
  return `${base}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}
const { requireAuth } = require('../middleware/security');

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync('trustvault-timing-equaliser', 12);
// Used only to keep timing uniform when an email has no account.
const NO_USER_ID = '00000000-0000-0000-0000-000000000000';

async function issueVerification(user, tx) {
  const { code } = await createEmailVerificationCode(tx, user.id);
  await appendAudit(tx, {
    action: ACTIONS.USER_EMAIL_VERIFICATION_REQUESTED,
    actorId: user.id,
    actorEmail: user.email,
    targetType: 'USER',
    targetId: user.id,
    metadata: { email: user.email },
  });
  return code;
}

router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const { name, email, password } = registerSchema.parse(req.body);

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw errors.conflict('An account with that email already exists');

    const passwordHash = await hashPassword(password);

    const requireVerification = config.email.requireVerification;
    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name, email, passwordHash, role: 'USER' },
      });
      // When verification is mandatory, do not hand out a usable session until
      // the address is confirmed. The client shows a "check your email" state.
      let sessionToken = null;
      if (!requireVerification) {
        sessionToken = (await createSession(tx, user.id, req)).token;
      }
      await appendAudit(tx, {
        action: ACTIONS.USER_REGISTERED,
        actorId: user.id,
        actorEmail: user.email,
        targetType: 'USER',
        targetId: user.id,
        metadata: { email: user.email, role: user.role },
      });
      const verificationCode = await issueVerification(user, tx);
      return { user, sessionToken, verificationCode };
    });

    // Send after commit so a mail failure does not roll back account creation.
    // Do not block the HTTP response on SMTP; log failures for diagnosis.
    const delivery = sendVerificationEmail({
      to: result.user.email,
      name: result.user.name,
      code: result.verificationCode,
    }).catch((error) => {
      // eslint-disable-next-line no-console
      console.error(
        JSON.stringify({
          level: 'error',
          message: 'Verification email failed',
          error: error.message,
          code: error.code || null,
          command: error.command || null,
        })
      );
    });
    if (config.isTest) await delivery;

    if (result.sessionToken) setSessionCookie(res, result.sessionToken);
    res.status(201).json({
      user: publicUser(result.user),
      emailVerificationRequired: requireVerification,
    });
  })
);

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);

    const user = await prisma.user.findUnique({ where: { email } });
    // Always perform a bcrypt comparison, even for unknown accounts, so that
    // response timing does not reveal whether an email is registered.
    const valid = await verifyPassword(password, user ? user.passwordHash : DUMMY_HASH);

    if (!user || !valid) {
      await prisma.$transaction(async (tx) => {
        await appendAudit(tx, {
          action: ACTIONS.USER_LOGIN_FAILED,
          actorId: null,
          actorEmail: email,
          targetType: 'AUTH',
          targetId: null,
          metadata: { email, reason: 'invalid_credentials', ip: req.ip || null },
        });
      });
      throw errors.unauthorized('Invalid email or password');
    }

    if (config.email.requireVerification && !user.emailVerifiedAt) {
      throw errors.forbidden('Verify your email address before signing in. You can request a new verification code.');
    }

    const { token } = await prisma.$transaction(async (tx) => {
      const session = await createSession(tx, user.id, req);
      await appendAudit(tx, {
        action: ACTIONS.USER_LOGIN,
        actorId: user.id,
        actorEmail: user.email,
        targetType: 'USER',
        targetId: user.id,
        metadata: { ip: req.ip || null },
      });
      return session;
    });

    setSessionCookie(res, token);
    res.json({ user: publicUser(user) });
  })
);

router.post(
  '/forgot-password',
  asyncHandler(async (req, res) => {
    const { email } = forgotPasswordSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email } });

    // Always return the same response to avoid account enumeration.
    const generic = {
      message: 'If an account with that email exists, a password reset link has been sent.',
    };

    if (!user) {
      // Perform comparable work so the response time does not reveal existence.
      await dummyOtpCompare('000000');
      return res.json(generic);
    }

    const { code } = await prisma.$transaction(async (tx) => {
      // Invalidate old unused codes so only the newest code works.
      await invalidatePasswordResetCodes(tx, user.id);
      const created = await createPasswordResetCode(tx, user.id, req);
      await appendAudit(tx, {
        action: ACTIONS.USER_PASSWORD_RESET_REQUESTED,
        actorId: user.id,
        actorEmail: user.email,
        targetType: 'USER',
        targetId: user.id,
        metadata: { ip: req.ip || null },
      });
      return created;
    });

    // Do not await SMTP in production: the response time should not reveal
    // whether the address exists. Tests await so the in-memory outbox is ready.
    const resetUrl = `${appUrl('/reset-password')}?email=${encodeURIComponent(user.email)}&code=${encodeURIComponent(code)}`;
    const delivery = sendPasswordResetEmail({ to: user.email, name: user.name, code, resetUrl }).catch((error) => {
      // eslint-disable-next-line no-console
      console.error(
        JSON.stringify({
          level: 'error',
          message: 'Password reset email failed',
          error: error.message,
          code: error.code || null,
          command: error.command || null,
        })
      );
    });
    if (config.isTest) await delivery;

    return res.json(generic);
  })
);

router.post(
  '/reset-password',
  asyncHandler(async (req, res) => {
    const { email, code, password } = resetPasswordSchema.parse(req.body);

    const user = await prisma.user.findUnique({ where: { email } });
    const record = await verifyPasswordResetCode(prisma, user ? user.id : NO_USER_ID, code);
    if (!user || !record) {
      throw errors.badRequest('This code is invalid or has expired. Please request a new one.');
    }

    const passwordHash = await hashPassword(password);
    const result = await prisma.$transaction(async (tx) => {
      const consumed = await consumePasswordResetCode(tx, record);
      if (!consumed) {
        throw errors.badRequest('This code is invalid or has expired. Please request a new one.');
      }

      // A valid emailed code proves control of the address, so it also
      // satisfies email verification if that was still outstanding.
      const updated = await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, emailVerifiedAt: user.emailVerifiedAt || new Date() },
      });
      await invalidatePasswordResetCodes(tx, user.id);
      await destroyAllSessionsForUser(tx, user.id);

      await appendAudit(tx, {
        action: ACTIONS.USER_PASSWORD_RESET,
        actorId: user.id,
        actorEmail: user.email,
        targetType: 'USER',
        targetId: user.id,
        metadata: { ip: req.ip || null },
      });

      return updated;
    });

    clearSessionCookie(res);
    res.json({ message: 'Password updated. Sign in with your new password.', email: result.email });
  })
);

router.post(
  '/verify-email',
  asyncHandler(async (req, res) => {
    const { email, code } = verifyEmailSchema.parse(req.body);

    const user = await prisma.user.findUnique({ where: { email } });
    const record = await verifyEmailVerificationCode(prisma, user ? user.id : NO_USER_ID, code);
    if (!user || !record) {
      throw errors.badRequest('This code is invalid or has expired. Please request a new one.');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const consumed = await consumeEmailVerificationCode(tx, record);
      if (!consumed) {
        throw errors.badRequest('This code is invalid or has expired. Please request a new one.');
      }

      const result = await tx.user.update({
        where: { id: user.id },
        data: { emailVerifiedAt: user.emailVerifiedAt || new Date() },
      });
      await invalidateEmailVerificationCodes(tx, user.id);

      await appendAudit(tx, {
        action: ACTIONS.USER_EMAIL_VERIFIED,
        actorId: user.id,
        actorEmail: user.email,
        targetType: 'USER',
        targetId: user.id,
        metadata: { email: user.email },
      });

      return result;
    });

    res.json({ message: 'Email verified. You can now sign in.', user: publicUser(updated) });
  })
);

router.post(
  '/resend-verification',
  asyncHandler(async (req, res) => {
    const { email } = forgotPasswordSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { email } });

    // Always answer the same way so the endpoint cannot be used to discover
    // which addresses have accounts (or whether they are already verified).
    const generic = {
      message:
        'If an account with that email exists and is not yet verified, a new verification code has been sent.',
    };

    if (!user || user.emailVerifiedAt) {
      // Perform comparable work so the response time does not reveal status.
      await dummyOtpCompare('000000');
      return res.json(generic);
    }

    const { code } = await prisma.$transaction(async (tx) => {
      await invalidateEmailVerificationCodes(tx, user.id);
      const created = await createEmailVerificationCode(tx, user.id);
      await appendAudit(tx, {
        action: ACTIONS.USER_EMAIL_VERIFICATION_REQUESTED,
        actorId: req.user ? req.user.id : null,
        actorEmail: user.email,
        targetType: 'USER',
        targetId: user.id,
        metadata: { email: user.email, resend: true },
      });
      return created;
    });

    const delivery = sendVerificationEmail({ to: user.email, name: user.name, code }).catch((error) => {
      // eslint-disable-next-line no-console
      console.error(
        JSON.stringify({
          level: 'error',
          message: 'Verification email failed',
          error: error.message,
          code: error.code || null,
          command: error.command || null,
        })
      );
    });
    if (config.isTest) await delivery;

    return res.json(generic);
  })
);

router.post(
  '/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    await prisma.$transaction(async (tx) => {
      await tx.session.deleteMany({ where: { id: req.sessionId } });
      await appendAudit(tx, {
        action: ACTIONS.USER_LOGOUT,
        actorId: req.user.id,
        actorEmail: req.user.email,
        targetType: 'USER',
        targetId: req.user.id,
        metadata: { ip: req.ip || null },
      });
    });

    clearSessionCookie(res);
    res.status(204).end();
  })
);

router.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ user: publicUser(req.user) });
  })
);

// Best-effort cleanup for a browser presenting an already-invalid session.
router.post(
  '/logout-invalid',
  asyncHandler(async (req, res) => {
    await destroySessionByToken(prisma, req.sessionToken);
    clearSessionCookie(res);
    res.status(204).end();
  })
);

module.exports = router;
