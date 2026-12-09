'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');

const BCRYPT_ROUNDS = 12;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

async function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

function newSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashSessionToken(token) {
  return crypto.createHash('sha256').update(`trustvault:session:${token}`).digest('hex');
}

function newOpaqueToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashOneTimeToken(purpose, token) {
  return crypto.createHash('sha256').update(`trustvault:${purpose}:${token}`).digest('hex');
}

function sessionExpiryDate() {
  return new Date(Date.now() + config.cookie.maxAgeMs);
}

function cookieOptions() {
  return {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
    path: '/',
    maxAge: config.cookie.maxAgeMs,
  };
}

function setSessionCookie(res, token) {
  res.cookie(config.cookie.name, token, cookieOptions());
}

function clearSessionCookie(res) {
  res.clearCookie(config.cookie.name, {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
    path: '/',
  });
}

async function createSession(db, userId, req) {
  const token = newSessionToken();
  const session = await db.session.create({
    data: {
      tokenHash: hashSessionToken(token),
      userId,
      expiresAt: sessionExpiryDate(),
      ipAddress: req.ip || null,
      userAgent: String(req.get('user-agent') || '').slice(0, 300) || null,
    },
  });
  return { token, session };
}

async function resolveSession(db, token) {
  if (!token || typeof token !== 'string' || token.length < 20) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: true },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await db.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  return session;
}

async function destroySessionByToken(db, token) {
  if (!token) return;
  await db.session
    .deleteMany({ where: { tokenHash: hashSessionToken(token) } })
    .catch(() => {});
}

async function destroyAllSessionsForUser(db, userId) {
  await db.session.deleteMany({ where: { userId } });
}

async function createPasswordResetToken(db, userId, req) {
  const token = newOpaqueToken();
  const record = await db.passwordResetToken.create({
    data: {
      userId,
      tokenHash: hashOneTimeToken('password-reset', token),
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
      ipAddress: req?.ip || null,
    },
  });
  return { token, record };
}

async function consumePasswordResetToken(db, token) {
  if (!token || typeof token !== 'string') return null;
  const tokenHash = hashOneTimeToken('password-reset', token);
  const record = await db.passwordResetToken.findUnique({ where: { tokenHash }, include: { user: true } });
  if (!record) return null;
  if (record.usedAt || record.expiresAt.getTime() <= Date.now()) return null;

  const consumed = await db.passwordResetToken.updateMany({
    where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (consumed.count !== 1) return null;
  return record;
}

async function invalidatePasswordResetTokens(db, userId) {
  await db.passwordResetToken.updateMany({
    where: { userId, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
}

async function createEmailVerificationToken(db, userId) {
  const token = newOpaqueToken();
  const record = await db.emailVerificationToken.create({
    data: {
      userId,
      tokenHash: hashOneTimeToken('email-verify', token),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
    },
  });
  return { token, record };
}

async function consumeEmailVerificationToken(db, token) {
  if (!token || typeof token !== 'string') return null;
  const tokenHash = hashOneTimeToken('email-verify', token);
  const record = await db.emailVerificationToken.findUnique({ where: { tokenHash }, include: { user: true } });
  if (!record) return null;
  if (record.usedAt || record.expiresAt.getTime() <= Date.now()) return null;

  const consumed = await db.emailVerificationToken.updateMany({
    where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
  if (consumed.count !== 1) return null;
  return record;
}

async function invalidateEmailVerificationTokens(db, userId) {
  await db.emailVerificationToken.updateMany({
    where: { userId, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    emailVerifiedAt: user.emailVerifiedAt || null,
    createdAt: user.createdAt,
  };
}

module.exports = {
  BCRYPT_ROUNDS,
  PASSWORD_RESET_TTL_MS,
  EMAIL_VERIFICATION_TTL_MS,
  hashPassword,
  verifyPassword,
  createSession,
  resolveSession,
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
  hashSessionToken,
  publicUser,
};
