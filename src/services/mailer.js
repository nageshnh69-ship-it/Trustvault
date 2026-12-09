'use strict';

const config = require('../config');

let transporterPromise = null;

/**
 * In test (and console-preview) mode the generated message is kept in memory so
 * the test-suite can follow the real one-time link without contacting a mail
 * server. This is never used to deliver mail in production.
 */
const outbox = [];

function recordPreview(message) {
  if (!config.isTest) return;
  outbox.push(message);
  if (outbox.length > 50) outbox.shift();
}

function getOutbox() {
  return outbox;
}

function clearOutbox() {
  outbox.length = 0;
}

async function getTransporter() {
  if (!config.email.smtpHost) return null;
  if (!transporterPromise) {
    transporterPromise = (async () => {
      // Lazy-load so local dev/tests do not require SMTP dependencies at runtime.
      const nodemailer = require('nodemailer');
      const transport = nodemailer.createTransport({
        host: config.email.smtpHost,
        port: config.email.smtpPort,
        secure: config.email.smtpSecure,
        auth:
          config.email.smtpUser || config.email.smtpPass
            ? {
                user: config.email.smtpUser,
                pass: config.email.smtpPass,
              }
            : undefined,
      });
      return transport;
    })();
  }
  return transporterPromise;
}

function appUrl(pathname) {
  const base = (config.appOrigin || 'http://localhost:5173').replace(/\/+$/, '');
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
  return `${base}${path}`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendMail({ to, subject, text, html }) {
  const transporter = await getTransporter();
  if (!transporter) {
    // In production a missing SMTP configuration must never cause the token to
    // be written to logs. Fail (the HTTP response stays generic) instead.
    if (config.isProduction) {
      throw new Error('SMTP is not configured; email delivery is unavailable');
    }
    const preview = {
      delivered: false,
      transport: 'console',
      to,
      subject,
      text,
      html,
      at: new Date().toISOString(),
    };
    recordPreview(preview);
    // Development fallback: expose the actionable link in server logs.
    // Never use this mode for real production email delivery.
    if (!config.isTest) {
      // eslint-disable-next-line no-console
      console.log(
        JSON.stringify({
          level: 'info',
          event: 'email.preview',
          to,
          subject,
          text,
        })
      );
    }
    return { delivered: false, transport: 'console' };
  }

  await transporter.sendMail({
    from: config.email.from,
    to,
    subject,
    text,
    html,
  });
  return { delivered: true, transport: 'smtp' };
}

async function sendPasswordResetEmail({ to, name, token }) {
  const resetUrl = appUrl(`/reset-password?token=${encodeURIComponent(token)}`);
  const safeName = escapeHtml(name || 'there');
  const subject = 'Reset your TrustVault password';
  const text = [
    `Hi ${name || 'there'},`,
    '',
    'We received a request to reset your TrustVault password.',
    'Use the secure link below to choose a new password:',
    resetUrl,
    '',
    'This link expires in 30 minutes and can be used only once.',
    'If you did not request this, you can ignore this email. Your password will not change.',
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
      <h2 style="margin:0 0 12px;color:#08111f">Reset your TrustVault password</h2>
      <p style="margin:0 0 16px;line-height:1.6">Hi ${safeName},</p>
      <p style="margin:0 0 16px;line-height:1.6">We received a request to reset your TrustVault password. Use the secure button below to choose a new password.</p>
      <p style="margin:24px 0">
        <a href="${resetUrl}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:600">Reset password</a>
      </p>
      <p style="margin:0 0 12px;line-height:1.6;font-size:14px;color:#475569">This link expires in 30 minutes and can be used only once.</p>
      <p style="margin:0 0 8px;line-height:1.6;font-size:14px;color:#475569">If the button does not work, copy this link:</p>
      <p style="margin:0;word-break:break-all;font-size:13px;color:#0f766e">${escapeHtml(resetUrl)}</p>
      <p style="margin:24px 0 0;line-height:1.6;font-size:13px;color:#64748b">If you did not request this, you can ignore this email. Your password will remain unchanged.</p>
    </div>
  `;

  return sendMail({ to, subject, text, html });
}

async function sendVerificationEmail({ to, name, token }) {
  const verifyUrl = appUrl(`/verify-email?token=${encodeURIComponent(token)}`);
  const safeName = escapeHtml(name || 'there');
  const subject = 'Verify your TrustVault email address';
  const text = [
    `Hi ${name || 'there'},`,
    '',
    'Confirm your email address to finish securing your TrustVault account:',
    verifyUrl,
    '',
    'This link expires in 24 hours and can be used only once.',
    'If you did not create a TrustVault account, you can ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
      <h2 style="margin:0 0 12px;color:#08111f">Verify your TrustVault email</h2>
      <p style="margin:0 0 16px;line-height:1.6">Hi ${safeName},</p>
      <p style="margin:0 0 16px;line-height:1.6">Confirm your email address to finish securing your TrustVault account.</p>
      <p style="margin:24px 0">
        <a href="${verifyUrl}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:10px;font-weight:600">Verify email</a>
      </p>
      <p style="margin:0 0 12px;line-height:1.6;font-size:14px;color:#475569">This link expires in 24 hours and can be used only once.</p>
      <p style="margin:0 0 8px;line-height:1.6;font-size:14px;color:#475569">If the button does not work, copy this link:</p>
      <p style="margin:0;word-break:break-all;font-size:13px;color:#0f766e">${escapeHtml(verifyUrl)}</p>
    </div>
  `;

  return sendMail({ to, subject, text, html });
}

module.exports = {
  appUrl,
  sendPasswordResetEmail,
  sendVerificationEmail,
  getOutbox,
  clearOutbox,
};
