'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../db');
const { asyncHandler, errors } = require('../errors');
const { registerSchema, loginSchema } = require('../validation');
const {
  hashPassword,
  verifyPassword,
  createSession,
  destroySessionByToken,
  setSessionCookie,
  clearSessionCookie,
  publicUser,
} = require('../services/auth');
const { ACTIONS, appendAudit } = require('../services/audit');
const { requireAuth } = require('../middleware/security');

const router = express.Router();
const DUMMY_HASH = bcrypt.hashSync('trustvault-timing-equaliser', 12);

router.post(
  '/register',
  asyncHandler(async (req, res) => {
    const { name, email, password } = registerSchema.parse(req.body);

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) throw errors.conflict('An account with that email already exists');

    const passwordHash = await hashPassword(password);

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { name, email, passwordHash, role: 'USER' },
      });
      const { token } = await createSession(tx, user.id, req);
      await appendAudit(tx, {
        action: ACTIONS.USER_REGISTERED,
        actorId: user.id,
        actorEmail: user.email,
        targetType: 'USER',
        targetId: user.id,
        metadata: { email: user.email, role: user.role },
      });
      return { user, token };
    });

    setSessionCookie(res, result.token);
    res.status(201).json({ user: publicUser(result.user) });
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

router.post('/logout', requireAuth, asyncHandler(async (req, res) => {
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
}));

router.get('/me', requireAuth, asyncHandler(async (req, res) => {
  res.json({ user: publicUser(req.user) });
}));

// Best-effort cleanup for a browser presenting an already-invalid session.
router.post('/logout-invalid', asyncHandler(async (req, res) => {
  await destroySessionByToken(prisma, req.sessionToken);
  clearSessionCookie(res);
  res.status(204).end();
}));

module.exports = router;
