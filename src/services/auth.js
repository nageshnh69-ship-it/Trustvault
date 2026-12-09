'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');

const BCRYPT_ROUNDS = 12;
// A 6-digit code has only 20 bits of entropy, so it is guarded by a short
// lifetime, a hard attempt cap and the auth rate limiter (see app.js).
const OTP_HASH_ROUNDS = 10;
const OTP_LENGTH = 6;
const OTP_MAX_ATTEMPTS = 5;
const PASSWORD_RESET_TTL_MS = 10 * 60 * 1000;
const EMAIL_VERIFICATION_TTL_MS = 10 * 60 * 1000;
const OTP_DUMMY_HASH = bcrypt.hashSync('trustvault-otp-timing-equaliser', OTP_HASH_ROUNDS);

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

function newOtpCode() {
  return String(crypto.randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0');
}

async function hashOtpCode(code) {
  return bcrypt.hash(code, OTP_HASH_ROUNDS);
}

async function dummyOtpCompare(code) {
  // Equalise response timing when no active code exists for the address.
  await bcrypt.compare(String(code || ''), OTP_DUMMY_HASH).catch(() => {});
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

async function createPasswordResetCode(db, userId, req) {
  const code = newOtpCode();
  const record = await db.passwordResetToken.create({
    data: {
      userId,
      codeHash: await hashOtpCode(code),
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
      ipAddress: req?.ip || null,
    },
  });
  return { code, record };
}

async function findActiveOtp(db, model, userId) {
  return db[model].findFirst({
    where: {
      userId,
      usedAt: null,
      expiresAt: { gt: new Date() },
      attempts: { lt: OTP_MAX_ATTEMPTS },
    },
    orderBy: { createdAt: 'desc' },
  });
}

/**
 * Compares a submitted code with the newest active code for the user. A wrong
 * guess increments the attempt counter; once the cap is reached the record is
 * treated as unusable and the user must request a new code.
 */
async function verifyOtpCode(db, model, userId, code) {
  const normalised = String(code || '').trim();
  const record = await findActiveOtp(db, model, userId);
  if (!record) {
    await dummyOtpCompare(normalised);
    return null;
  }

  const matches = await bcrypt.compare(normalised, record.codeHash).catch(() => false);
  if (!matches) {
    await db[model]
      .update({ where: { id: record.id }, data: { attempts: { increment: 1 } } })
      .catch(() => {});
    return null;
  }
  return record;
}

/**
 * Marks a verified code used inside the caller's transaction. The conditional
 * update guarantees a code can be consumed exactly once even under concurrency.
 */
async function consumeOtpCode(db, model, record) {
  const consumed = await db[model].updateMany({
    where: {
      id: record.id,
      usedAt: null,
      expiresAt: { gt: new Date() },
      attempts: { lt: OTP_MAX_ATTEMPTS },
    },
    data: { usedAt: new Date() },
  });
  return consumed.count === 1;
}

async function verifyPasswordResetCode(db, userId, code) {
  return verifyOtpCode(db, 'passwordResetToken', userId, code);
}

async function verifyEmailVerificationCode(db, userId, code) {
  return verifyOtpCode(db, 'emailVerificationToken', userId, code);
}

async function consumePasswordResetCode(db, record) {
  return consumeOtpCode(db, 'passwordResetToken', record);
}

async function consumeEmailVerificationCode(db, record) {
  return consumeOtpCode(db, 'emailVerificationToken', record);
}

async function invalidatePasswordResetCodes(db, userId) {
  await db.passwordResetToken.updateMany({
    where: { userId, usedAt: null, expiresAt: { gt: new Date() } },
    data: { usedAt: new Date() },
  });
}

async function createEmailVerificationCode(db, userId) {
  const code = newOtpCode();
  const record = await db.emailVerificationToken.create({
    data: {
      userId,
      codeHash: await hashOtpCode(code),
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
    },
  });
  return { code, record };
}

async function invalidateEmailVerificationCodes(db, userId) {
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
  OTP_LENGTH,
  OTP_MAX_ATTEMPTS,
  PASSWORD_RESET_TTL_MS,
  EMAIL_VERIFICATION_TTL_MS,
  hashPassword,
  verifyPassword,
  dummyOtpCompare,
  createSession,
  resolveSession,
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
  hashSessionToken,
  publicUser,
};
