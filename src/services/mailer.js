'use strict';

const config = require('../config');

let transporterPromise = null;

/**
 * In test (and console-preview) mode the generated message is kept in memory so
 * the test-suite can follow the real one-time code without contacting a mail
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
        // Fail fast with a clear error instead of hanging (common on Render when
        // the port/secure combo is wrong, e.g. 587 with secure=true).
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });

      // Verify the connection once at startup/use so misconfig is visible in logs.
      await transport.verify();
      return transport;
    })().catch((error) => {
      // Allow a later attempt after a transient/config fix.
      transporterPromise = null;
      throw error;
    });
  }
  return transporterPromise;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseFrom(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^(.*)<([^>]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^"|"$/g, '');
    const email = match[2].trim();
    return name ? { name, email } : { email };
  }
  return { email: raw };
}

async function sendViaBrevo({ to, subject, text, html }) {
  const sender = parseFrom(config.email.from);
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'api-key': config.email.brevoApiKey,
    },
    body: JSON.stringify({
      sender,
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
  });

  const bodyText = await res.text().catch(() => '');
  let body = null;
  try { body = bodyText ? JSON.parse(bodyText) : null; } catch { body = bodyText; }

  if (!res.ok) {
    const detail = body && body.message ? body.message : (bodyText || res.statusText);
    throw new Error(`Brevo API ${res.status}: ${detail}`);
  }

  const messageId = body && body.messageId ? body.messageId : null;
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({ level: 'info', event: 'email.sent', provider: 'brevo-api', to, subject, messageId })
  );
  return { delivered: true, transport: 'brevo-api', messageId };
}

async function sendMail({ to, subject, text, html }) {
  // Preferred: Brevo HTTPS API (works on Render; avoids SMTP port timeouts).
  if (config.email.brevoApiKey) {
    return sendViaBrevo({ to, subject, text, html });
  }

  const transporter = await getTransporter();
  if (!transporter) {
    // In production a missing mail configuration must never cause the token to
    // be written to logs. Fail (the HTTP response stays generic) instead.
    if (config.isProduction) {
      throw new Error(
        'Email is not configured. Set BREVO_API_KEY and EMAIL_FROM in Render Environment (recommended), or set SMTP_HOST/SMTP_PORT/SMTP_SECURE/SMTP_USER/SMTP_PASS.'
      );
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
    // Development fallback: expose the actionable code in server logs.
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

  const info = await transporter.sendMail({
    from: config.email.from,
    to,
    subject,
    text,
    html,
  });
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({
      level: 'info',
      event: 'email.sent',
      provider: 'smtp',
      to,
      subject,
      messageId: info && info.messageId ? info.messageId : null,
    })
  );
  return { delivered: true, transport: 'smtp', messageId: info && info.messageId };
}

async function sendPasswordResetEmail({ to, name, code, resetUrl }) {
  const safeName = escapeHtml(name || 'there');
  const safeCode = escapeHtml(code);
  const safeResetUrl = resetUrl ? escapeHtml(resetUrl) : '';
  const subject = 'Reset your TrustVault password';
  const text = [
    `Hi ${name || 'there'},`,
    '',
    'We received a request to reset your TrustVault password.',
    resetUrl ? 'Open this link to reset your password:' : 'Enter this 6-digit code to reset your password:',
    '',
    resetUrl ? `    ${resetUrl}` : `    ${code}`,
    '',
    'Your 6-digit reset code (enter this on the reset page):',
    '',
    `    ${code}`,
    '',
    'The code expires in 10 minutes, can be used only once, and allows 5 attempts.',
    'If you did not request this, you can ignore this email. Your password will not change.',
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
      <h2 style="margin:0 0 12px;color:#08111f">Reset your TrustVault password</h2>
      <p style="margin:0 0 16px;line-height:1.6">Hi ${safeName},</p>
      <p style="margin:0 0 16px;line-height:1.6">We received a request to reset your TrustVault password. Use the button below, or enter the code in the app.</p>
      ${safeResetUrl ? `<p style="margin:24px 0"><a href="${safeResetUrl}" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">Reset password</a></p>
      <p style="margin:0 0 16px;line-height:1.6;font-size:13px;color:#475569">If the button does not work, open this link:<br><a href="${safeResetUrl}" style="color:#047857;word-break:break-all">${safeResetUrl}</a></p>` : ''}
      <p style="margin:0 0 8px;line-height:1.6;font-size:14px;color:#475569">Your 6-digit reset code:</p>
      <p style="margin:0 0 24px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:34px;font-weight:700;letter-spacing:0.28em;color:#047857">${safeCode}</p>
      <p style="margin:0 0 12px;line-height:1.6;font-size:14px;color:#475569">The code expires in 10 minutes, can be used only once, and allows 5 attempts.</p>
      <p style="margin:24px 0 0;line-height:1.6;font-size:13px;color:#64748b">If you did not request this, you can ignore this email. Your password will remain unchanged.</p>
    </div>
  `;

  return sendMail({ to, subject, text, html });
}

async function sendVerificationEmail({ to, name, code }) {
  const safeName = escapeHtml(name || 'there');
  const safeCode = escapeHtml(code);
  const subject = 'Verify your TrustVault email address';
  const text = [
    `Hi ${name || 'there'},`,
    '',
    'Confirm your email address to finish securing your TrustVault account.',
    'Enter this 6-digit code in the app:',
    '',
    `    ${code}`,
    '',
    'The code expires in 10 minutes, can be used only once, and allows 5 attempts.',
    'If you did not create a TrustVault account, you can ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family:Inter,Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a">
      <h2 style="margin:0 0 12px;color:#08111f">Verify your TrustVault email</h2>
      <p style="margin:0 0 16px;line-height:1.6">Hi ${safeName},</p>
      <p style="margin:0 0 16px;line-height:1.6">Confirm your email address to finish securing your TrustVault account. Enter this code in the app:</p>
      <p style="margin:24px 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:34px;font-weight:700;letter-spacing:0.28em;color:#047857">${safeCode}</p>
      <p style="margin:0 0 12px;line-height:1.6;font-size:14px;color:#475569">The code expires in 10 minutes, can be used only once, and allows 5 attempts.</p>
    </div>
  `;

  return sendMail({ to, subject, text, html });
}

module.exports = {
  sendPasswordResetEmail,
  sendVerificationEmail,
  getOutbox,
  clearOutbox,
};
