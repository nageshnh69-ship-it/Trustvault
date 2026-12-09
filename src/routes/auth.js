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
  createSession,
  destroySessionByToken,
  destroyAllSessionsForUser,
  createPasswordResetToken,
  consumePasswordResetToken,
  invalidatePasswordResetTokens,
  createEmailVerificationToken,
  consumeEmailVerificationToken,
  invalidateEmailVerificationTokens,
  setSessionCookie,
  clearSessionCookie,
  publicUser,
} = require('../services/auth');
const { ACTIONS, appendAudit } = require('../services/audit');
const { sendPasswordResetEmail, sendVerificationEmail } = require('../services/mailer');
const { requireAuth } = require('../middleware/security');

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync('trustvault-timing-equaliser', 12);

async function issueVerification(user, tx) {
  const { token } = await createEmailVerificationToken(tx, user.id);
  await appendAudit(tx, {
    action: ACTIONS.USER_EMAIL_VERIFICATION_REQUESTED,
    actorId: user.id,
    actorEmail: user.email,
    targetType: 'USER',
    targetId: user.id,
    metadata: { email: user.email },
  });
  return token;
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
      const verificationToken = await issueVerification(user, tx);
      return { user, sessionToken, verificationToken };
    });

    // Send after commit so a mail failure does not roll back account creation.
    try {
      await sendVerificationEmail({
        to: result.user.email,
        name: result.user.name,
        token: result.verificationToken,
      });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(JSON.stringify({ level: 'error', message: 'Verification email failed', error: error.message }));
    }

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
      throw errors.forbidden('Verify your email address before signing in. You can request a new verification link.');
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
      // Small no-op audit-free path; avoid leaking existence.
      return res.json(generic);
    }

    const { token } = await prisma.$transaction(async (tx) => {
      // Invalidate old unused tokens so only the newest link works.
      await invalidatePasswordResetTokens(tx, user.id);
      const created = await createPasswordResetToken(tx, user.id, req);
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
    const delivery = sendPasswordResetEmail({ to: user.email, name: user.name, token }).catch((error) => {
      // eslint-disable-next-line no-console
      console.error(JSON.stringify({ level: 'error', message: 'Password reset email failed', error: error.message }));
    });
    if (config.isTest) await delivery;

    return res.json(generic);
  })
);

router.post(
  '/reset-password',
  asyncHandler(async (req, res) => {
    const { token, password } = resetPasswordSchema.parse(req.body);

    const result = await prisma.$transaction(async (tx) => {
      const record = await consumePasswordResetToken(tx, token);
      if (!record) {
        throw errors.badRequest('This password reset link is invalid or has expired. Please request a new one.');
      }

      const passwordHash = await hashPassword(password);
      // Receiving the reset link proves control of the address, so it also
      // satisfies email verification if that was still outstanding.
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash, emailVerifiedAt: record.user.emailVerifiedAt || new Date() },
      });
      await invalidatePasswordResetTokens(tx, record.userId);
      await destroyAllSessionsForUser(tx, record.userId);

      await appendAudit(tx, {
        action: ACTIONS.USER_PASSWORD_RESET,
        actorId: record.userId,
        actorEmail: record.user.email,
        targetType: 'USER',
        targetId: record.userId,
        metadata: { ip: req.ip || null },
      });

      return record.user;
    });

    clearSessionCookie(res);
    res.json({ message: 'Password updated. Sign in with your new password.', email: result.email });
  })
);

router.post(
  '/verify-email',
  asyncHandler(async (req, res) => {
    const { token } = verifyEmailSchema.parse(req.body);

    const user = await prisma.$transaction(async (tx) => {
      const record = await consumeEmailVerificationToken(tx, token);
      if (!record) {
        throw errors.badRequest('This verification link is invalid or has expired. Please request a new one.');
      }

      const updated = await tx.user.update({
        where: { id: record.userId },
        data: { emailVerifiedAt: record.user.emailVerifiedAt || new Date() },
      });
      await invalidateEmailVerificationTokens(tx, record.userId);

      await appendAudit(tx, {
        action: ACTIONS.USER_EMAIL_VERIFIED,
        actorId: record.userId,
        actorEmail: record.user.email,
        targetType: 'USER',
        targetId: record.userId,
        metadata: { email: record.user.email },
      });

      return updated;
    });

    res.json({ message: 'Email verified. You can now sign in.', user: publicUser(user) });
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
        'If an account with that email exists and is not yet verified, a new verification link has been sent.',
    };

    if (!user || user.emailVerifiedAt) return res.json(generic);

    const { token } = await prisma.$transaction(async (tx) => {
      await invalidateEmailVerificationTokens(tx, user.id);
      const created = await createEmailVerificationToken(tx, user.id);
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

    const delivery = sendVerificationEmail({ to: user.email, name: user.name, token }).catch((error) => {
      // eslint-disable-next-line no-console
      console.error(JSON.stringify({ level: 'error', message: 'Verification email failed', error: error.message }));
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
