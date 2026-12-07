'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');

const BCRYPT_ROUNDS = 12;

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

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  };
}

module.exports = {
  BCRYPT_ROUNDS,
  hashPassword,
  verifyPassword,
  createSession,
  resolveSession,
  destroySessionByToken,
  destroyAllSessionsForUser,
  setSessionCookie,
  clearSessionCookie,
  hashSessionToken,
  publicUser,
};
