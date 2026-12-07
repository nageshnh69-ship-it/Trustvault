'use strict';

const {
  app,
  prisma,
  request,
  registerUser,
  uploadDocument,
} = require('./helpers');

const SECRET = 'DO-NOT-LEAK-THIS-CONTENT';

describe('Security hardening', () => {
  test('sets defensive headers and hides Express', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });

  test('registration cannot grant itself the ADMIN role', async () => {
    const email = `privilege.${Date.now()}@example.com`;
    const res = await request(app).post('/api/auth/register').send({
      name: 'Would-be Admin',
      email,
      password: 'ValidPassw0rd!',
      role: 'ADMIN',
    });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('USER');
    const stored = await prisma.user.findUnique({ where: { email } });
    expect(stored.role).toBe('USER');
  });

  test('rejects unsupported, spoofed and oversized uploads', async () => {
    const { agent } = await registerUser();

    const html = await agent
      .post('/api/documents')
      .attach('file', Buffer.from('<script>alert(1)</script>'), {
        filename: 'attack.html',
        contentType: 'text/html',
      });
    expect(html.status).toBe(400);

    const spoofed = await agent
      .post('/api/documents')
      .attach('file', Buffer.from('not a real png'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    expect(spoofed.status).toBe(400);
    expect(spoofed.body.error.message).toMatch(/contents do not match/i);

    const wrongExtension = await agent
      .post('/api/documents')
      .attach('file', Buffer.from('plain text'), {
        filename: 'payload.exe',
        contentType: 'text/plain',
      });
    expect(wrongExtension.status).toBe(400);

    const oversized = await agent
      .post('/api/documents')
      .attach('file', Buffer.alloc(1024 * 1024 + 32, 0x41), {
        filename: 'big.txt',
        contentType: 'text/plain',
      });
    expect(oversized.status).toBe(413);

    const empty = await agent
      .post('/api/documents')
      .attach('file', Buffer.alloc(0), { filename: 'empty.txt', contentType: 'text/plain' });
    expect(empty.status).toBe(400);
  });

  test('sanitises uploaded filenames and keeps files out of the web root', async () => {
    const { agent } = await registerUser();
    const uploaded = await uploadDocument(agent, {
      filename: '../../etc/passwd.txt',
      content: SECRET,
    });
    expect(uploaded.status).toBe(201);
    expect(uploaded.body.document.originalName).toBe('passwd.txt');

    const document = await prisma.document.findUnique({
      where: { id: uploaded.body.document.id },
    });
    expect(document.storageKey).toMatch(/^documents\/[0-9a-f-]{36}$/);

    const direct = await request(app).get(`/storage/${document.storageKey}`);
    expect(direct.text || '').not.toContain(SECRET);
    expect(direct.headers['content-type'] || '').not.toBe('text/plain');
  });

  test('rejects malformed JSON without crashing', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "broken"');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  test('client-supplied document ids are validated, never trusted', async () => {
    const { agent } = await registerUser();
    const cases = ['../../etc/passwd', '1', 'null', '00000000-0000-0000-0000-000000000000'];
    for (const id of cases) {
      const res = await agent.get(`/api/documents/${encodeURIComponent(id)}/download`);
      expect([400, 404]).toContain(res.status);
      expect(res.status).not.toBe(500);
    }
  });

  test('downloads always use attachment semantics and no-store caching', async () => {
    const { agent } = await registerUser();
    const uploaded = await uploadDocument(agent, { content: SECRET });
    const download = await agent.get(`/api/documents/${uploaded.body.document.id}/download`);
    expect(download.status).toBe(200);
    expect(download.headers['content-type']).toBe('application/octet-stream');
    expect(download.headers['content-disposition']).toContain('attachment');
    expect(download.headers['cache-control']).toContain('no-store');
    expect(download.headers['x-content-type-options']).toBe('nosniff');
  });
});
