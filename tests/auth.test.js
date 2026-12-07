'use strict';

const {
  app,
  prisma,
  bcrypt,
  request,
  registerUser,
  uniqueEmail,
} = require('./helpers');

describe('Authentication and sessions', () => {
  test('registers a user, hashes the password and issues a hardened session cookie', async () => {
    const email = uniqueEmail('alice');
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Alice Owner', email, password: 'AlicePassw0rd!' });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email, name: 'Alice Owner', role: 'USER' });
    expect(res.body.user.passwordHash).toBeUndefined();

    const stored = await prisma.user.findUnique({ where: { email } });
    expect(stored.passwordHash).not.toBe('AlicePassw0rd!');
    expect(stored.passwordHash.startsWith('$2')).toBe(true);
    expect(await bcrypt.compare('AlicePassw0rd!', stored.passwordHash)).toBe(true);

    const cookie = res.headers['set-cookie'].join(';');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('AlicePassw0rd!');

    const sessions = await prisma.session.findMany({ where: { userId: stored.id } });
    expect(sessions).toHaveLength(1);
    const rawToken = decodeURIComponent(res.headers['set-cookie'][0].split(';')[0].split('=')[1]);
    expect(sessions[0].tokenHash).not.toBe(rawToken);
    expect(sessions[0].tokenHash).toHaveLength(64);

    const me = await request(app).get('/api/auth/me').set('Cookie', res.headers['set-cookie'][0]);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(email);
  });

  test('rejects duplicate email, weak passwords and invalid email addresses', async () => {
    const { email } = await registerUser();

    const duplicate = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Duplicate', email, password: 'AnotherPassw0rd!' });
    expect(duplicate.status).toBe(409);

    const weak = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Weak', email: uniqueEmail('weak'), password: 'short1' });
    expect(weak.status).toBe(400);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');

    const predictable = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Weak', email: uniqueEmail('weak'), password: 'password1234' });
    expect(predictable.status).toBe(400);

    const badEmail = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Bad', email: 'not-an-email', password: 'ValidPassw0rd!' });
    expect(badEmail.status).toBe(400);
  });

  test('returns the same generic error for unknown account and wrong password', async () => {
    const { email } = await registerUser();

    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email, password: 'WrongPassw0rd!' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: uniqueEmail('ghost'), password: 'WrongPassw0rd!' });

    expect(wrongPassword.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrongPassword.body.error.message).toBe(unknown.body.error.message);
    expect(wrongPassword.body.error.message).toBe('Invalid email or password');
  });

  test('logout destroys the server-side session even if the old cookie is replayed', async () => {
    const { agent, setCookie } = await registerUser();
    const cookie = setCookie[0];

    const before = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(before.status).toBe(200);

    const logout = await agent.post('/api/auth/logout');
    expect(logout.status).toBe(204);

    const replayed = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(replayed.status).toBe(401);
  });

  test('expired sessions are rejected', async () => {
    const { user, setCookie } = await registerUser();
    await prisma.session.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await request(app).get('/api/auth/me').set('Cookie', setCookie[0]);
    expect(res.status).toBe(401);
  });

  test('document and admin routes reject anonymous callers', async () => {
    const list = await request(app).get('/api/documents');
    expect(list.status).toBe(401);
    const admin = await request(app).get('/api/admin/audit');
    expect(admin.status).toBe(401);
  });

  test('rejects state-changing requests from a foreign origin', async () => {
    const { agent } = await registerUser();
    const res = await agent
      .post('/api/auth/logout')
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site');
    expect(res.status).toBe(403);

    const stillValid = await agent.get('/api/auth/me');
    expect(stillValid.status).toBe(200);
  });
});
