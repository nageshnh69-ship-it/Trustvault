'use strict';

const {
  app,
  request,
  registerUser,
  uploadDocument,
  shareDocument,
  auditActions,
  prisma,
  PDF,
} = require('./helpers');

describe('Document access guarantees (G1, G2, G3)', () => {
  async function setup() {
    const owner = await registerUser({ name: 'Owner One' });
    const recipient = await registerUser({ name: 'Recipient One' });
    const uploaded = await uploadDocument(owner.agent, {
      filename: 'secret.txt',
      content: 'TOP-SECRET-CONTENT',
    });
    expect(uploaded.status).toBe(201);
    return { owner, recipient, document: uploaded.body.document };
  }

  test('G1: every document request is authorised; strangers cannot enumerate documents', async () => {
    const { owner, recipient, document } = await setup();

    const anonymous = await request(app).get(`/api/documents/${document.id}/view`);
    expect(anonymous.status).toBe(401);

    for (const path of ['', '/view', '/download', '/audit']) {
      const res = await recipient.agent.get(`/api/documents/${document.id}${path}`);
      expect([403, 404]).toContain(res.status);
      expect(res.status).toBe(404);
    }

    const randomId = '00000000-0000-4000-8000-000000000000';
    expect((await recipient.agent.get(`/api/documents/${randomId}`)).status).toBe(404);
    expect((await owner.agent.get('/api/documents/not-a-uuid')).status).toBe(404);

    const list = await recipient.agent.get('/api/documents');
    expect(list.status).toBe(200);
    expect(list.body.shared).toHaveLength(0);
    expect(list.body.owned).toHaveLength(0);
  });

  test('G2: downloads are checked on every request and revocation is immediate, even for saved URLs', async () => {
    const { owner, recipient, document } = await setup();

    const grant = await shareDocument(owner.agent, document.id, recipient.email, 'DOWNLOAD');
    expect(grant.status).toBe(201);

    const firstDownload = await recipient.agent.get(`/api/documents/${document.id}/download`);
    expect(firstDownload.status).toBe(200);
    expect(firstDownload.headers['content-disposition']).toContain('attachment');
    expect(firstDownload.headers['cache-control']).toContain('no-store');
    expect(firstDownload.body.toString()).toContain('TOP-SECRET-CONTENT');

    const revoke = await owner.agent.delete(
      `/api/documents/${document.id}/shares/${grant.body.share.id}`
    );
    expect(revoke.status).toBe(204);

    // The exact same URL (simulating a bookmarked/downloaded link) now fails.
    const savedUrlDownload = await recipient.agent.get(`/api/documents/${document.id}/download`);
    expect(savedUrlDownload.status).toBe(404);
    const savedUrlView = await recipient.agent.get(`/api/documents/${document.id}/view`);
    expect(savedUrlView.status).toBe(404);

    const afterRevoke = await recipient.agent.get('/api/documents');
    expect(afterRevoke.body.shared).toHaveLength(0);

    // Re-sharing creates a new grant and access works again.
    const regrant = await shareDocument(owner.agent, document.id, recipient.email, 'DOWNLOAD');
    expect(regrant.status).toBe(201);
    expect(regrant.body.share.id).not.toBe(grant.body.share.id);
    expect((await recipient.agent.get(`/api/documents/${document.id}/download`)).status).toBe(200);
  });

  test('G3: VIEW permission allows viewing but never downloading', async () => {
    const { owner, recipient } = await setup();
    const uploaded = await uploadDocument(owner.agent, {
      filename: 'contract.pdf',
      mimeType: 'application/pdf',
      content: PDF,
    });
    const document = uploaded.body.document;

    const grant = await shareDocument(owner.agent, document.id, recipient.email, 'VIEW');
    expect(grant.status).toBe(201);

    const view = await recipient.agent.get(`/api/documents/${document.id}/view`);
    expect(view.status).toBe(200);
    expect(view.body.document.id).toBe(document.id);
    expect(view.body.preview).toBeNull();
    expect(view.body.document.access).toMatchObject({
      level: 'VIEW',
      canView: true,
      canDownload: false,
    });

    const download = await recipient.agent.get(`/api/documents/${document.id}/download`);
    expect(download.status).toBe(403);
    expect(download.body.error.code).toBe('FORBIDDEN');

    // A view request must never be audited as a download.
    const actions = await auditActions(document.id);
    expect(actions.filter((action) => action === 'DOCUMENT_VIEWED')).toHaveLength(1);
    expect(actions.filter((action) => action === 'DOCUMENT_DOWNLOADED')).toHaveLength(0);
  });

  test('upgrading VIEW to DOWNLOAD is audited and takes effect immediately', async () => {
    const { owner, recipient, document } = await setup();
    const grant = await shareDocument(owner.agent, document.id, recipient.email, 'VIEW');
    expect((await recipient.agent.get(`/api/documents/${document.id}/download`)).status).toBe(403);

    const upgrade = await shareDocument(owner.agent, document.id, recipient.email, 'DOWNLOAD');
    expect(upgrade.status).toBe(200);
    expect(upgrade.body.share.permission).toBe('DOWNLOAD');

    const download = await recipient.agent.get(`/api/documents/${document.id}/download`);
    expect(download.status).toBe(200);

    const actions = await auditActions(document.id);
    expect(actions.filter((action) => action === 'SHARE_PERMISSION_CHANGED')).toHaveLength(1);
    expect(actions.filter((action) => action === 'DOCUMENT_SHARED')).toHaveLength(1);
  });

  test('owner and admin can view/download; recipients see only their own documents', async () => {
    const { owner, recipient, document } = await setup();
    const admin = await registerUser({ name: 'Admin', role: 'ADMIN' });

    expect((await owner.agent.get(`/api/documents/${document.id}/download`)).status).toBe(200);
    expect((await admin.agent.get(`/api/documents/${document.id}/download`)).status).toBe(200);
    expect((await admin.agent.get(`/api/documents/${document.id}/view`)).status).toBe(200);

    const recipientList = await recipient.agent.get('/api/documents');
    expect(recipientList.body.owned).toHaveLength(0);
    expect(recipientList.body.shared).toHaveLength(0);
  });

  test('viewing a text file returns a bounded preview and never the attachment', async () => {
    const { owner, recipient, document } = await setup();
    await shareDocument(owner.agent, document.id, recipient.email, 'VIEW');

    const view = await recipient.agent.get(`/api/documents/${document.id}/view`);
    expect(view.status).toBe(200);
    expect(view.body.preview.kind).toBe('text');
    expect(view.body.preview.content).toContain('TOP-SECRET-CONTENT');
    expect(view.headers['content-disposition']).toBeUndefined();
    expect(view.headers['content-type']).toContain('application/json');
  });

  test('deleted documents can no longer be accessed and all shares are revoked', async () => {
    const { owner, recipient, document } = await setup();
    await shareDocument(owner.agent, document.id, recipient.email, 'DOWNLOAD');

    const deleted = await owner.agent.delete(`/api/documents/${document.id}`);
    expect(deleted.status).toBe(204);

    expect((await recipient.agent.get(`/api/documents/${document.id}/download`)).status).toBe(404);
    expect((await owner.agent.get(`/api/documents/${document.id}`)).status).toBe(404);
    expect((await owner.agent.get('/api/documents')).body.owned).toHaveLength(0);

    const shares = await prisma.share.findMany({ where: { documentId: document.id } });
    expect(shares.every((share) => share.revokedAt !== null)).toBe(true);
    expect(await auditActions(document.id)).toContain('DOCUMENT_DELETED');
  });
});
