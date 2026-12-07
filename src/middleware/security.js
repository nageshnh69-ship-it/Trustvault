'use strict';

const crypto = require('crypto');
const config = require('../config');
const prisma = require('../db');
const { resolveSession } = require('../services/auth');
const { errors } = require('../errors');

function requestContext(req, res, next) {
  req.id = req.get('x-request-id') || crypto.randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
}

/**
 * Loads the server-side session referenced by the HttpOnly cookie. The cookie
 * carries a random token; only its SHA-256 hash is stored in PostgreSQL.
 */
async function optionalAuth(req, res, next) {
  try {
    const token = req.cookies ? req.cookies[config.cookie.name] : null;
    req.sessionToken = token || null;
    if (token) {
      const session = await resolveSession(prisma, token);
      if (session) {
        req.user = session.user;
        req.sessionId = session.id;
        // Throttled housekeeping; never blocks the request.
        if (Date.now() - session.lastUsedAt.getTime() > 60 * 60 * 1000) {
          prisma.session
            .update({ where: { id: session.id }, data: { lastUsedAt: new Date() } })
            .catch(() => {});
        }
      }
    }
    next();
  } catch (error) {
    next(error);
  }
}

function requireAuth(req, res, next) {
  if (!req.user) return next(errors.unauthorized());
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.user) return next(errors.unauthorized());
  if (req.user.role !== 'ADMIN') return next(errors.forbidden('Administrator access required'));
  return next();
}

/**
 * CSRF defence in depth on top of SameSite=Strict cookies: state-changing
 * requests must either carry no Origin (non-browser client) or an allowed one.
 */
function enforceSameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const origin = req.get('origin');
  const fetchSite = req.get('sec-fetch-site');
  if (fetchSite === 'cross-site') {
    return next(errors.forbidden('Cross-site request rejected'));
  }
  if (!origin) return next();

  const requestOrigin = `${req.protocol}://${req.get('host')}`;
  const allowed = new Set([requestOrigin, ...config.allowedOrigins]);
  if (!allowed.has(origin)) {
    return next(errors.forbidden('Origin is not allowed'));
  }
  return next();
}

function requestLogger(req, res, next) {
  if (config.isTest) return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const line = {
      level: res.statusCode >= 500 ? 'error' : 'info',
      requestId: req.id,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      status: res.statusCode,
      ms: Math.round(ms),
      userId: req.user ? req.user.id : undefined,
    };
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(line));
  });
  next();
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
}

module.exports = {
  requestContext,
  optionalAuth,
  requireAuth,
  requireAdmin,
  enforceSameOrigin,
  requestLogger,
  securityHeaders,
};
