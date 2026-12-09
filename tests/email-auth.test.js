'use strict';

const {
  app,
  prisma,
  request,
  registerUser,
  uniqueEmail,
} = require('./helpers');
const { getOutbox } = require('../src/services/mailer');

function tokenFromEmail(email, pathname) {
  const pattern = new RegExp(`${pathname.replace(/\//g, '\\/')}\\?token=([^\\s<"]+)`);
  const messages = getOutbox().filter((message) => message.to === email);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const match = messages[index].text.match(pattern);
    if (match) return decodeURIComponent(match[1]);
  }
  throw new Error(`No ${pathname} link was emailed to ${email}`);
}

async function actionsFor(userId) {
  const rows = await prisma.auditLog.findMany({
    where: { targetId: userId },
    orderBy: { seq: 'asc' },
  });
  return rows.map((row) => row.action);
}

describe('Email verification and password reset', () => {
  test('registration emails a one-time verification link that marks the address verified', async () => {
    const { user, email } = await registerUser({ name: 'Verify Me' });

    expect(user.emailVerifiedAt).toBeNull();
    const token = tokenFromEmail(email, '/verify-email');

    const verify = await request(app).post('/api/auth/verify-email').send({ token });
    expect(verify.status).toBe(200);
    expect(verify.body.user.emailVerifiedAt).toBeTruthy();

    const stored = await prisma.user.findUnique({ where: { id: user.id } });
    expect(stored.emailVerifiedAt).toBeInstanceOf(Date);

    // A token can only be used once.
    const replay = await request(app).post('/api/auth/verify-email').send({ token });
    expect(replay.status).toBe(400);

    const actions = await actionsFor(user.id);
    expect(actions).toContain('USER_EMAIL_VERIFICATION_REQUESTED');
    expect(actions).toContain('USER_EMAIL_VERIFIED');
  });

  test('password reset always responds generically and stores only hashed tokens', async () => {
    const unknown = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: uniqueEmail('ghost') });
    expect(unknown.status).toBe(200);
    expect(await prisma.passwordResetToken.count()).toBe(0);

    const { user, email } = await registerUser();
    const known = await request(app).post('/api/auth/forgot-password').send({ email });
    expect(known.status).toBe(200);
    expect(known.body.message).toBe(unknown.body.message);

    const token = tokenFromEmail(email, '/reset-password');
    const record = await prisma.passwordResetToken.findFirst({ where: { userId: user.id } });
    expect(record).toBeTruthy();
    expect(record.tokenHash).not.toBe(token);
    expect(record.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(record.usedAt).toBeNull();
  });

  test('resetting a password revokes sessions, rotates the credential and is single use', async () => {
    const { user, email, password, setCookie } = await registerUser();
    const oldCookie = setCookie[0];

    await request(app).post('/api/auth/forgot-password').send({ email });
    const token = tokenFromEmail(email, '/reset-password');

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'BrandNewPassw0rd!2026' });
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
      .send({ token, password: 'YetAnotherPassw0rd!1' });
    expect(reuse.status).toBe(400);

    const actions = await actionsFor(user.id);
    expect(actions).toContain('USER_PASSWORD_RESET_REQUESTED');
    expect(actions).toContain('USER_PASSWORD_RESET');
  });

  test('expired reset and verification tokens are rejected', async () => {
    const { user, email } = await registerUser();
    await request(app).post('/api/auth/forgot-password').send({ email });
    const resetToken = tokenFromEmail(email, '/reset-password');

    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token: resetToken, password: 'TooLatePassw0rd!1' });
    expect(reset.status).toBe(400);

    const verifyToken = tokenFromEmail(email, '/verify-email');
    await prisma.emailVerificationToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const verify = await request(app).post('/api/auth/verify-email').send({ token: verifyToken });
    expect(verify.status).toBe(400);
  });

  test('weak new passwords are rejected without consuming the reset token', async () => {
    const { user, email } = await registerUser();
    await request(app).post('/api/auth/forgot-password').send({ email });
    const token = tokenFromEmail(email, '/reset-password');

    const weak = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, password: 'short1' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');

    const record = await prisma.passwordResetToken.findFirst({ where: { userId: user.id } });
    expect(record.usedAt).toBeNull();
  });

  test('resend verification is generic and does not issue tokens for verified accounts', async () => {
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

  test('production never writes reset tokens to logs when SMTP is missing', async () => {
    const config = require('../src/config');
    const { sendPasswordResetEmail } = require('../src/services/mailer');
    const original = config.isProduction;
    config.isProduction = true;
    try {
      await expect(
        sendPasswordResetEmail({ to: 'someone@example.com', name: 'Someone', token: 'do-not-log-me' })
      ).rejects.toThrow(/SMTP/i);
      expect(getOutbox()).toHaveLength(0);
    } finally {
      config.isProduction = original;
    }
  });

  test('enforcing verified email blocks login until the link is opened', async () => {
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

      const token = tokenFromEmail(email, '/verify-email');
      const verify = await request(app).post('/api/auth/verify-email').send({ token });
      expect(verify.status).toBe(200);

      const allowed = await request(app).post('/api/auth/login').send({ email, password });
      expect(allowed.status).toBe(200);
    } finally {
      config.email.requireVerification = original;
    }
  });
});
