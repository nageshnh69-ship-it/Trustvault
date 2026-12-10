'use strict';

const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');

// Load environment before anything reads process.env.
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

if (process.env.NODE_ENV === 'test' && process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

function bool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function list(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test';
// APP_ORIGIN is the public browser origin used for CORS and same-origin checks.
// Render injects RENDER_EXTERNAL_URL, so fall back to it before localhost.
const appOrigin =
  process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'http://localhost:5173';
// Render injects RENDER_EXTERNAL_URL; trusting it keeps same-origin requests
// working in production even when APP_ORIGIN has not been configured yet.
const allowedOrigins = Array.from(
  new Set(
    [appOrigin, process.env.RENDER_EXTERNAL_URL, ...list(process.env.ALLOWED_ORIGINS)].filter(Boolean)
  )
);

const config = {
  root: ROOT,
  nodeEnv,
  isProduction,
  isTest,
  port: int(process.env.PORT, 4000),
  databaseUrl: process.env.DATABASE_URL,
  appOrigin,
  allowedOrigins,
  trustProxy: process.env.TRUST_PROXY ? bool(process.env.TRUST_PROXY, false) : isProduction,
  cookie: {
    name: process.env.COOKIE_NAME || 'tv_session',
    secure: process.env.COOKIE_SECURE === undefined ? isProduction : bool(process.env.COOKIE_SECURE),
    sameSite: 'strict',
    maxAgeMs: int(process.env.SESSION_TTL_HOURS, 168) * 60 * 60 * 1000,
  },
  storage: {
    driver: (process.env.STORAGE_DRIVER || 'local').toLowerCase(),
    dir: path.resolve(ROOT, process.env.STORAGE_DIR || './storage'),
    bucket: process.env.S3_BUCKET || '',
    region: process.env.S3_REGION || 'auto',
    endpoint: process.env.S3_ENDPOINT || '',
    accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
    forcePathStyle: bool(process.env.S3_FORCE_PATH_STYLE, false),
  },
  upload: {
    maxBytes: int(process.env.MAX_UPLOAD_BYTES, 25 * 1024 * 1024),
  },
  rateLimitDisabled: isTest || bool(process.env.RATE_LIMIT_DISABLED, false),
  admin: {
    email: process.env.ADMIN_EMAIL || '',
    password: process.env.ADMIN_PASSWORD || '',
    name: process.env.ADMIN_NAME || 'TrustVault Admin',
  },
  email: {
    // Preferred for Brevo: set BREVO_API_KEY (HTTPS, no SMTP ports/timeouts).
    // Otherwise configure SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS.
    // When neither is configured, codes/links are logged to the server console (dev only).
    brevoApiKey: process.env.BREVO_API_KEY || '',
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: int(process.env.SMTP_PORT, 587),
    // Default to implicit TLS on port 465; STARTTLS/upgrade on 587.
    smtpSecure: process.env.SMTP_SECURE === undefined ? int(process.env.SMTP_PORT, 587) === 465 : bool(process.env.SMTP_SECURE, false),
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    from: process.env.EMAIL_FROM || 'TrustVault <no-reply@trustvault.local>',
    requireVerification: bool(process.env.REQUIRE_EMAIL_VERIFICATION, false),
  },
  clientDist: path.join(ROOT, 'client', 'dist'),
};

if (!config.databaseUrl && !isTest) {
  throw new Error('DATABASE_URL is required. Copy .env.example to .env first.');
}

if (isProduction && !config.cookie.secure) {
  // Secure cookies are mandatory in production; warn loudly but keep working
  // behind a TLS-terminating proxy if the operator explicitly opted out.
  // eslint-disable-next-line no-console
  console.warn('[trustvault] WARNING: COOKIE_SECURE is disabled in production.');
}

if (config.storage.driver === 's3') {
  const missing = ['bucket', 'accessKeyId', 'secretAccessKey'].filter((key) => !config.storage[key]);
  if (missing.length) {
    throw new Error(`S3 storage is selected but missing: ${missing.join(', ')}`);
  }
}

if (!isTest) {
  fs.mkdirSync(config.storage.dir, { recursive: true });
}

module.exports = config;
