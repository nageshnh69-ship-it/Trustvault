'use strict';

const {
  request,
  prisma,
  registerUser,
  uploadDocument,
  shareDocument,
  docAudit,
  auditActions,
  globalAudit,
} = require('./helpers');
const {
  verifyAuditChain,
  computeEntryHash,
  GENESIS_HASH,
} = require('../src/services/audit');

describe('Tamper-evident audit logging (G5)', () => {
  async function setup() {
    const owner = await registerUser({ name: 'Audit Owner' });
    const recipient = await registerUser({ name: 'Audit Recipient' });
    const admin = await registerUser({ name: 'Audit Admin', role: 'ADMIN' });
    const uploaded = await uploadDocument(owner.agent, {
      filename: 'audit.txt',
      content: 'audit me',
    });
    const document = uploaded.body.document;
    return { owner, recipient, admin, document };
  }

  test('records every relevant action exactly once', async () => {
    const { owner, recipient, document } = await setup();

    const grant = await shareDocument(owner.agent, document.id, recipient.email, 'VIEW');
    await recipient.agent.get(`/api/documents/${document.id}/view`);
    await shareDocument(owner.agent, document.id, recipient.email, 'DOWNLOAD');
    await recipient.agent.get(`/api/documents/${document.id}/download`);

    const actions = await auditActions(document.id);
    const count = (action) => actions.filter((entry) => entry === action).length;

    expect(count('DOCUMENT_UPLOADED')).toBe(1);
    expect(count('DOCUMENT_SHARED')).toBe(1);
    expect(count('DOCUMENT_VIEWED')).toBe(1);
    expect(count('SHARE_PERMISSION_CHANGED')).toBe(1);
    expect(count('DOCUMENT_DOWNLOADED')).toBe(1);
    expect(count('DOCUMENT_SHARE_REVOKED')).toBe(0);

    // Metadata reads and list endpoints must not be mistaken for views.
    await owner.agent.get(`/api/documents/${document.id}`);
    await recipient.agent.get('/api/documents');
    expect((await auditActions(document.id)).filter((a) => a === 'DOCUMENT_VIEWED')).toHaveLength(1);

    // A second genuine view creates exactly one additional entry.
    await recipient.agent.get(`/api/documents/${document.id}/view`);
    expect((await auditActions(document.id)).filter((a) => a === 'DOCUMENT_VIEWED')).toHaveLength(2);

    await owner.agent.delete(`/api/documents/${document.id}/shares/${grant.body.share.id}`);
    expect((await auditActions(document.id)).filter((a) => a === 'DOCUMENT_SHARE_REVOKED')).toHaveLength(1);
  });

  test('failed or forbidden actions never leave partial audit entries', async () => {
    const { owner, recipient, document } = await setup();
    const before = await prisma.auditLog.count();

    const missingRecipient = await shareDocument(
      owner.agent,
      document.id,
      'nobody@example.com',
      'VIEW'
    );
    expect(missingRecipient.status).toBe(404);

    await shareDocument(owner.agent, document.id, recipient.email, 'VIEW');
    const afterGrant = await prisma.auditLog.count();
    expect(afterGrant).toBe(before + 1);

    expect((await recipient.agent.get(`/api/documents/${document.id}/download`)).status).toBe(403);
    expect(await prisma.auditLog.count()).toBe(afterGrant);
  });

  test('the hash chain links every entry to its predecessor', async () => {
    const { owner, document } = await setup();
    await owner.agent.get(`/api/documents/${document.id}/view`);
    await owner.agent.get(`/api/documents/${document.id}/download`);

    const rows = await globalAudit();
    expect(rows.length).toBeGreaterThan(3);
    expect(rows[0].seq).toBe(1n);
    expect(rows[0].prevHash).toBe(GENESIS_HASH);

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      expect(row.seq).toBe(BigInt(index + 1));
      expect(row.prevHash).toBe(index === 0 ? GENESIS_HASH : rows[index - 1].hash);
      expect(computeEntryHash(row)).toBe(row.hash);
    }

    const verification = await verifyAuditChain(prisma);
    expect(verification.valid).toBe(true);
    expect(verification.checked).toBe(rows.length);
    expect(verification.headHash).toBe(rows[rows.length - 1].hash);
  });

  test('direct UPDATE and DELETE on audit rows are rejected by the database', async () => {
    const { document } = await setup();

    await expect(
      prisma.$executeRawUnsafe(`UPDATE audit_logs SET action = 'TAMPERED' WHERE document_id = $1::uuid`, document.id)
    ).rejects.toThrow(/append-only/i);

    await expect(
      prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE document_id = $1::uuid`, document.id)
    ).rejects.toThrow(/append-only/i);

    const verification = await verifyAuditChain(prisma);
    expect(verification.valid).toBe(true);
  });

  test('privileged tampering is detectable: modified entry breaks verification', async () => {
    const { document } = await setup();
    await docAudit(document.id);
    const rows = await globalAudit();
    const target = rows.find((row) => row.documentId === document.id);
    expect(target).toBeTruthy();

    await prisma.$executeRawUnsafe('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_immutable');
    try {
      await prisma.$executeRawUnsafe(
        `UPDATE audit_logs SET metadata = $1::jsonb WHERE seq = $2`,
        JSON.stringify({ originalName: 'forged.txt', tampered: true }),
        target.seq
      );
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_immutable');
    }

    const verification = await verifyAuditChain(prisma);
    expect(verification.valid).toBe(false);
    expect(verification.firstInvalidSeq).toBe(target.seq.toString());
    expect(verification.reason).toMatch(/hash/i);

    // The API reports the same corruption to administrators.
    const admin = await registerUser({ name: 'Verify Admin', role: 'ADMIN' });
    const response = await admin.agent.get('/api/admin/audit/verify');
    expect(response.status).toBe(200);
    expect(response.body.verification.valid).toBe(false);
  });

  test('deleting the chain tail is detectable via the chain head state', async () => {
    const { document } = await setup();
    await docAudit(document.id);

    const last = (await globalAudit()).at(-1);
    await prisma.$executeRawUnsafe('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_immutable');
    try {
      await prisma.$executeRawUnsafe('DELETE FROM audit_logs WHERE seq = $1', last.seq);
    } finally {
      await prisma.$executeRawUnsafe('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_immutable');
    }

    const verification = await verifyAuditChain(prisma);
    expect(verification.valid).toBe(false);
    expect(verification.reason).toMatch(/chain head|chain state/i);
  });

  test('admin audit reads and verifications are themselves audited exactly once', async () => {
    const { admin } = await setup();

    const beforeRead = await prisma.auditLog.count({ where: { action: 'ADMIN_AUDIT_VIEWED' } });
    await admin.agent.get('/api/admin/audit');
    const afterRead = await prisma.auditLog.count({ where: { action: 'ADMIN_AUDIT_VIEWED' } });
    expect(afterRead).toBe(beforeRead + 1);

    const beforeVerify = await prisma.auditLog.count({ where: { action: 'ADMIN_AUDIT_VERIFIED' } });
    await admin.agent.get('/api/admin/audit/verify');
    const afterVerify = await prisma.auditLog.count({ where: { action: 'ADMIN_AUDIT_VERIFIED' } });
    expect(afterVerify).toBe(beforeVerify + 1);

    const verification = await verifyAuditChain(prisma);
    expect(verification.valid).toBe(true);
  });

  test('concurrent appends produce a single valid chain', async () => {
    const { owner, document } = await setup();

    const requests = Array.from({ length: 8 }, () =>
      owner.agent.get(`/api/documents/${document.id}/view`)
    );
    const responses = await Promise.all(requests);
    expect(responses.every((response) => response.status === 200)).toBe(true);

    const views = await prisma.auditLog.count({
      where: { documentId: document.id, action: 'DOCUMENT_VIEWED' },
    });
    expect(views).toBe(8);

    const verification = await verifyAuditChain(prisma);
    expect(verification.valid).toBe(true);
  });

  test('audit log pagination and filtering work for administrators', async () => {
    const { admin, document } = await setup();
    const filtered = await admin.agent.get(
      `/api/admin/audit?action=DOCUMENT_UPLOADED&documentId=${document.id}`
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body.entries).toHaveLength(1);
    expect(filtered.body.entries[0].documentId).toBe(document.id);
    expect(filtered.body.entries[0].documentName).toBe('audit.txt');
  });
});
