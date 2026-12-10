'use strict';

const {
  app,
  prisma,
  request,
  registerUser,
  uniqueEmail,
} = require('./helpers');
const { getOutbox } = require('../src/services/mailer');

function codeFromEmail(email) {
  const messages = getOutbox().filter((message) => message.to === email);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    // Emails render the code on its own line, padded by whitespace.
    const match = messages[index].text.match(/\n\s*(\d{6})\s*\n/);
    if (match) return match[1];
  }
  throw new Error(`No 6-digit code was emailed to ${email}`);
}

async function actionsFor(userId) {
  const rows = await prisma.auditLog.findMany({
    where: { targetId: userId },
    orderBy: { seq: 'asc' },
  });
  return rows.map((row) => row.action);
}

describe('Email verification and password reset', () => {
  test('registration emails a single-use verification code that marks the address verified', async () => {
    const { user, email } = await registerUser({ name: 'Verify Me' });

    expect(user.emailVerifiedAt).toBeNull();
    const code = codeFromEmail(email);

    const verify = await request(app).post('/api/auth/verify-email').send({ email, code });
    expect(verify.status).toBe(200);
    expect(verify.body.user.emailVerifiedAt).toBeTruthy();

    const stored = await prisma.user.findUnique({ where: { id: user.id } });
    expect(stored.emailVerifiedAt).toBeInstanceOf(Date);

    // A code can only be used once.
    const replay = await request(app).post('/api/auth/verify-email').send({ email, code });
    expect(replay.status).toBe(400);

    const actions = await actionsFor(user.id);
    expect(actions).toContain('USER_EMAIL_VERIFICATION_REQUESTED');
    expect(actions).toContain('USER_EMAIL_VERIFIED');
  });

  test('password reset always responds generically and stores only hashed codes', async () => {
    const unknown = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: uniqueEmail('ghost') });
    expect(unknown.status).toBe(200);
    expect(await prisma.passwordResetToken.count()).toBe(0);

    const { user, email } = await registerUser();
    const known = await request(app).post('/api/auth/forgot-password').send({ email });
    expect(known.status).toBe(200);
    expect(known.body.message).toBe(unknown.body.message);

    const code = codeFromEmail(email);
    const record = await prisma.passwordResetToken.findFirst({ where: { userId: user.id } });
    expect(record).toBeTruthy();
    expect(record.codeHash).not.toBe(code);
    expect(record.codeHash).toMatch(/^\$2[aby]\$10\$/);
    expect(record.usedAt).toBeNull();
    expect(record.attempts).toBe(0);
  });

  test('resetting a password revokes sessions, rotates the credential and is single use', async () => {
    const { user, email, password, setCookie } = await registerUser();
    const oldCookie = setCookie[0];

    await request(app).post('/api/auth/forgot-password').send({ email });
    const code = codeFromEmail(email);

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ email, code, password: 'BrandNewPassw0rd!2026' });
    expect(reset.status).toBe(200);
    expect(String(reset.headers['set-cookie'])).toContain('tv_session=;');

    // Every previous session is revoked, including the cookie captured at registration.
    const replayedSession = await request(app).get('/api/auth/me').set('Cookie', oldCookie);
    expect(replayedSession.status).toBe(401);

    const oldLogin = await request(app).post('/api/auth/login').send({ email, password });
    expect(oldLogin.status).toBe(401);

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'BrandNewPassw0rd!2026' });
    expect(newLogin.status).toBe(200);

    const reuse = await request(app)
      .post('/api/auth/reset-password')
      .send({ email, code, password: 'YetAnotherPassw0rd!1' });
    expect(reuse.status).toBe(400);

    const actions = await actionsFor(user.id);
    expect(actions).toContain('USER_PASSWORD_RESET_REQUESTED');
    expect(actions).toContain('USER_PASSWORD_RESET');
  });

  test('expired reset and verification codes are rejected', async () => {
    const { user, email } = await registerUser();
    const verifyCode = codeFromEmail(email);

    await request(app).post('/api/auth/forgot-password').send({ email });
    const resetCode = codeFromEmail(email);

    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ email, code: resetCode, password: 'TooLatePassw0rd!1' });
    expect(reset.status).toBe(400);

    await prisma.emailVerificationToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const verify = await request(app).post('/api/auth/verify-email').send({ email, code: verifyCode });
    expect(verify.status).toBe(400);
  });

  test('a code is locked after five wrong attempts', async () => {
    const { user, email } = await registerUser();
    const code = codeFromEmail(email);
    const wrong = code === '000000' ? '111111' : '000000';

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const rejected = await request(app)
        .post('/api/auth/verify-email')
        .send({ email, code: wrong });
      expect(rejected.status).toBe(400);
    }

    const record = await prisma.emailVerificationToken.findFirst({ where: { userId: user.id } });
    expect(record.attempts).toBe(5);

    // The correct code no longer works once the attempt cap is reached.
    const locked = await request(app).post('/api/auth/verify-email').send({ email, code });
    expect(locked.status).toBe(400);

    // Requesting a fresh code restores access.
    await request(app).post('/api/auth/resend-verification').send({ email });
    const freshCode = codeFromEmail(email);
    const verified = await request(app)
      .post('/api/auth/verify-email')
      .send({ email, code: freshCode });
    expect(verified.status).toBe(200);
  });

  test('weak new passwords are rejected without consuming the reset code', async () => {
    const { user, email } = await registerUser();
    await request(app).post('/api/auth/forgot-password').send({ email });
    const code = codeFromEmail(email);

    const weak = await request(app)
      .post('/api/auth/reset-password')
      .send({ email, code, password: 'short1' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');

    const record = await prisma.passwordResetToken.findFirst({ where: { userId: user.id } });
    expect(record.usedAt).toBeNull();
    expect(record.attempts).toBe(0);
  });

  test('resend verification is generic and does not issue codes for verified accounts', async () => {
    const { user, email } = await registerUser();
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });

    const before = await prisma.emailVerificationToken.count({ where: { userId: user.id } });
    const res = await request(app).post('/api/auth/resend-verification').send({ email });
    expect(res.status).toBe(200);
    expect(await prisma.emailVerificationToken.count({ where: { userId: user.id } })).toBe(before);

    const unknown = await request(app)
      .post('/api/auth/resend-verification')
      .send({ email: uniqueEmail('ghost') });
    expect(unknown.status).toBe(200);
    expect(unknown.body.message).toBe(res.body.message);
  });

  test('production never writes reset codes to logs when email is not configured', async () => {
    const config = require('../src/config');
    const { sendPasswordResetEmail } = require('../src/services/mailer');
    const original = config.isProduction;
    config.isProduction = true;
    try {
      await expect(
        sendPasswordResetEmail({ to: 'someone@example.com', name: 'Someone', code: '123456' })
      ).rejects.toThrow(/not configured/i);
      expect(getOutbox()).toHaveLength(0);
    } finally {
      config.isProduction = original;
    }
  });

  test('enforcing verified email blocks login until the code is entered', async () => {
    const config = require('../src/config');
    const original = config.email.requireVerification;
    config.email.requireVerification = true;
    try {
      const { email, password, setCookie } = await registerUser();
      // No usable session is issued while verification is mandatory.
      expect(setCookie).toBeUndefined();

      const blocked = await request(app).post('/api/auth/login').send({ email, password });
      expect(blocked.status).toBe(403);
      expect(blocked.body.error.message).toMatch(/verify your email/i);

      const code = codeFromEmail(email);
      const verify = await request(app).post('/api/auth/verify-email').send({ email, code });
      expect(verify.status).toBe(200);

      const allowed = await request(app).post('/api/auth/login').send({ email, password });
      expect(allowed.status).toBe(200);
    } finally {
      config.email.requireVerification = original;
    }
  });
});
