'use strict';

const {
  request,
  registerUser,
  uploadDocument,
  shareDocument,
} = require('./helpers');

describe('Management is restricted to owner or admin (G4)', () => {
  async function setup() {
    const owner = await registerUser({ name: 'Owner' });
    const recipient = await registerUser({ name: 'Recipient' });
    const thirdParty = await registerUser({ name: 'Third Party' });
    const admin = await registerUser({ name: 'Administrator', role: 'ADMIN' });
    const uploaded = await uploadDocument(owner.agent);
    const document = uploaded.body.document;
    const grant = await shareDocument(owner.agent, document.id, recipient.email, 'DOWNLOAD');
    return { owner, recipient, thirdParty, admin, document, grant: grant.body.share };
  }

  test('recipients with download permission still cannot share, revoke or delete', async () => {
    const { recipient, thirdParty, document, grant } = await setup();

    const share = await shareDocument(recipient.agent, document.id, thirdParty.email, 'DOWNLOAD');
    expect(share.status).toBe(403);

    const revoke = await recipient.agent.delete(`/api/documents/${document.id}/shares/${grant.id}`);
    expect(revoke.status).toBe(403);

    const change = await recipient.agent
      .patch(`/api/documents/${document.id}/shares/${grant.id}`)
      .send({ permission: 'VIEW' });
    expect(change.status).toBe(403);

    const remove = await recipient.agent.delete(`/api/documents/${document.id}`);
    expect(remove.status).toBe(403);
  });

  test('strangers cannot manage a document they cannot even see', async () => {
    const { thirdParty, document } = await setup();
    const res = await shareDocument(thirdParty.agent, document.id, thirdParty.email, 'VIEW');
    expect(res.status).toBe(404);
    expect((await thirdParty.agent.delete(`/api/documents/${document.id}`)).status).toBe(404);
  });

  test('the owner can share, change permission and revoke', async () => {
    const { owner, recipient, document, grant } = await setup();

    const change = await owner.agent
      .patch(`/api/documents/${document.id}/shares/${grant.id}`)
      .send({ permission: 'VIEW' });
    expect(change.status).toBe(200);
    expect(change.body.share.permission).toBe('VIEW');

    const revoke = await owner.agent.delete(`/api/documents/${document.id}/shares/${grant.id}`);
    expect(revoke.status).toBe(204);

    const revokedAgain = await owner.agent.delete(`/api/documents/${document.id}/shares/${grant.id}`);
    expect(revokedAgain.status).toBe(404);

    expect((await recipient.agent.get(`/api/documents/${document.id}/view`)).status).toBe(404);
  });

  test('an administrator can manage any document, including deletion', async () => {
    const { owner, admin, thirdParty, document, grant } = await setup();

    const share = await shareDocument(admin.agent, document.id, thirdParty.email, 'VIEW');
    expect(share.status).toBe(201);

    const revoke = await admin.agent.delete(`/api/documents/${document.id}/shares/${grant.id}`);
    expect(revoke.status).toBe(204);

    const remove = await admin.agent.delete(`/api/documents/${document.id}`);
    expect(remove.status).toBe(204);
    expect((await owner.agent.get(`/api/documents/${document.id}`)).status).toBe(404);
  });

  test('admin endpoints require the ADMIN role', async () => {
    const { owner } = await setup();

    expect((await owner.agent.get('/api/admin/audit')).status).toBe(403);
    expect((await owner.agent.get('/api/admin/audit/verify')).status).toBe(403);
    expect((await owner.agent.get('/api/admin/users')).status).toBe(403);
    expect((await owner.agent.get('/api/admin/stats')).status).toBe(403);
  });

  test('administrators can read the audit log and verify the chain', async () => {
    const { admin } = await setup();

    const audit = await admin.agent.get('/api/admin/audit?pageSize=100');
    expect(audit.status).toBe(200);
    expect(audit.body.entries.length).toBeGreaterThan(0);
    expect(audit.body.entries[0].hash).toHaveLength(64);

    const verify = await admin.agent.get('/api/admin/audit/verify');
    expect(verify.status).toBe(200);
    expect(verify.body.verification.valid).toBe(true);
    expect(verify.body.verification.checked).toBeGreaterThan(0);
  });

  test('document audit trails are visible only to the owner or an admin', async () => {
    const { owner, recipient, admin, document } = await setup();

    expect((await owner.agent.get(`/api/documents/${document.id}/audit`)).status).toBe(200);
    expect((await admin.agent.get(`/api/documents/${document.id}/audit`)).status).toBe(200);
    expect((await recipient.agent.get(`/api/documents/${document.id}/audit`)).status).toBe(403);

    const body = await owner.agent.get(`/api/documents/${document.id}/audit`);
    expect(body.body.entries.some((entry) => entry.action === 'DOCUMENT_SHARED')).toBe(true);
  });
});
