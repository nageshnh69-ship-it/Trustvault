'use strict';

const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const prisma = require('../db');
const config = require('../config');
const { asyncHandler, errors } = require('../errors');
const { requireAuth } = require('../middleware/security');
const { storage, newStorageKey } = require('../services/storage');
const { validateUpload, isTextMime, textPreview } = require('../services/files');
const {
  loadDocumentAccess,
  loadDocumentForManagement,
  serialiseDocument,
  serialiseShare,
} = require('../services/document-access');
const { ACTIONS, appendAudit, serialiseAuditRow, sha256 } = require('../services/audit');
const {
  createShareSchema,
  updateShareSchema,
  paginationSchema,
  uuidSchema,
} = require('../validation');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.upload.maxBytes, files: 1, fields: 10 },
});

router.use(requireAuth);

function documentId(req) {
  const parsed = uuidSchema.safeParse(req.params.id);
  if (!parsed.success) throw errors.notFound('Document not found');
  return parsed.data;
}

function shareId(req) {
  const parsed = uuidSchema.safeParse(req.params.shareId);
  if (!parsed.success) throw errors.notFound('Share not found');
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [owned, shares] = await Promise.all([
      prisma.document.findMany({
        where: { ownerId: req.user.id, deletedAt: null },
        include: {
          owner: { select: { id: true, email: true, name: true } },
          _count: { select: { shares: { where: { revokedAt: null } } } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.share.findMany({
        where: {
          userId: req.user.id,
          revokedAt: null,
          document: { deletedAt: null },
        },
        include: {
          document: {
            include: { owner: { select: { id: true, email: true, name: true } } },
          },
        },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);

    res.json({
      owned: owned.map((document) =>
        serialiseDocument(
          document,
          {
            level: 'OWNER',
            permission: 'DOWNLOAD',
            isOwner: true,
            isAdmin: false,
            canManage: true,
            canView: true,
            canDownload: true,
          },
          { activeShareCount: document._count.shares }
        )
      ),
      shared: shares.map((share) =>
        serialiseDocument(
          share.document,
          {
            level: share.permission,
            permission: share.permission,
            isOwner: false,
            isAdmin: false,
            canManage: false,
            canView: true,
            canDownload: share.permission === 'DOWNLOAD',
          },
          { sharedAt: share.updatedAt, shareId: share.id }
        )
      ),
    });
  })
);

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

router.post(
  '/',
  upload.single('file'),
  asyncHandler(async (req, res) => {
    const metadata = validateUpload(req.file);
    const id = crypto.randomUUID();
    const storageKey = newStorageKey(id);

    await storage.put(storageKey, req.file.buffer, metadata.mimeType);

    let created;
    try {
      created = await prisma.$transaction(async (tx) => {
        const document = await tx.document.create({
          data: {
            id,
            ownerId: req.user.id,
            originalName: metadata.originalName,
            storageKey,
            mimeType: metadata.mimeType,
            sizeBytes: metadata.sizeBytes,
            sha256: metadata.sha256,
          },
          include: { owner: { select: { id: true, email: true, name: true } } },
        });

        await appendAudit(tx, {
          action: ACTIONS.DOCUMENT_UPLOADED,
          actorId: req.user.id,
          actorEmail: req.user.email,
          documentId: document.id,
          targetType: 'DOCUMENT',
          targetId: document.id,
          metadata: {
            originalName: document.originalName,
            mimeType: document.mimeType,
            sizeBytes: document.sizeBytes,
            sha256: document.sha256,
          },
        });
        return document;
      });
    } catch (error) {
      await storage.remove(storageKey).catch(() => {});
      throw error;
    }

    res.status(201).json({
      document: serialiseDocument(created, {
        level: 'OWNER',
        permission: 'DOWNLOAD',
        isOwner: true,
        isAdmin: false,
        canManage: true,
        canView: true,
        canDownload: true,
      }),
    });
  })
);

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = documentId(req);
    const { document, access } = await loadDocumentAccess(prisma, req.user, id, 'VIEW');

    let sharedWith;
    if (access.canManage) {
      const shares = await prisma.share.findMany({
        where: { documentId: id, revokedAt: null },
        include: { user: { select: { id: true, email: true, name: true } } },
        orderBy: { createdAt: 'asc' },
      });
      sharedWith = shares.map(serialiseShare);
    }

    res.json({
      document: serialiseDocument(document, access, {
        sharedWith,
        activeShareCount: sharedWith ? sharedWith.length : undefined,
      }),
    });
  })
);

// ---------------------------------------------------------------------------
// View (permission: VIEW or DOWNLOAD). Never returns the original file bytes.
// ---------------------------------------------------------------------------

router.get(
  '/:id/view',
  asyncHandler(async (req, res) => {
    const id = documentId(req);

    const outcome = await prisma.$transaction(async (tx) => {
      const { document, access } = await loadDocumentAccess(tx, req.user, id, 'VIEW', {
        lock: true,
      });
      const buffer = await storage.get(document.storageKey);
      const digest = sha256(buffer);

      if (digest !== document.sha256) {
        await appendAudit(tx, {
          action: ACTIONS.DOCUMENT_INTEGRITY_FAILED,
          actorId: req.user.id,
          actorEmail: req.user.email,
          documentId: document.id,
          targetType: 'DOCUMENT',
          targetId: document.id,
          metadata: { expected: document.sha256, actual: digest, channel: 'view' },
        });
        return { integrityFailure: true };
      }

      const preview = isTextMime(document.mimeType) ? textPreview(buffer) : null;

      await appendAudit(tx, {
        action: ACTIONS.DOCUMENT_VIEWED,
        actorId: req.user.id,
        actorEmail: req.user.email,
        documentId: document.id,
        targetType: 'DOCUMENT',
        targetId: document.id,
        metadata: {
          permission: access.level,
          preview: preview ? preview.kind : 'none',
          sha256: document.sha256,
        },
      });

      return {
        document: serialiseDocument(document, access),
        preview,
        viewedAt: new Date().toISOString(),
      };
    });

    if (outcome.integrityFailure) {
      throw errors.internal('Document integrity check failed; access was blocked and logged');
    }

    res.json({
      ...outcome,
      previewNote: outcome.preview
        ? 'Server-generated preview. The original file is only available with download permission.'
        : 'This file type has no in-app preview. Download permission is required to retrieve the original file.',
    });
  })
);

// ---------------------------------------------------------------------------
// Download (permission: DOWNLOAD). Streamed through the API after a fresh
// authorisation check inside a row-locking transaction.
// ---------------------------------------------------------------------------

router.get(
  '/:id/download',
  asyncHandler(async (req, res) => {
    const id = documentId(req);

    const outcome = await prisma.$transaction(async (tx) => {
      const { document, access } = await loadDocumentAccess(tx, req.user, id, 'DOWNLOAD', {
        lock: true,
      });
      const buffer = await storage.get(document.storageKey);
      const digest = sha256(buffer);

      if (digest !== document.sha256) {
        await appendAudit(tx, {
          action: ACTIONS.DOCUMENT_INTEGRITY_FAILED,
          actorId: req.user.id,
          actorEmail: req.user.email,
          documentId: document.id,
          targetType: 'DOCUMENT',
          targetId: document.id,
          metadata: { expected: document.sha256, actual: digest, channel: 'download' },
        });
        return { integrityFailure: true };
      }

      await appendAudit(tx, {
        action: ACTIONS.DOCUMENT_DOWNLOADED,
        actorId: req.user.id,
        actorEmail: req.user.email,
        documentId: document.id,
        targetType: 'DOCUMENT',
        targetId: document.id,
        metadata: {
          permission: access.level,
          sizeBytes: document.sizeBytes,
          sha256: document.sha256,
        },
      });

      return { document, buffer };
    });

    if (outcome.integrityFailure) {
      throw errors.internal('Document integrity check failed; access was blocked and logged');
    }

    const { document, buffer } = outcome;
    const asciiName = document.originalName.replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 120);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Content-Length', buffer.length);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiName || 'document'}"; filename*=UTF-8''${encodeURIComponent(
        document.originalName
      )}`
    );
    res.send(buffer);
  })
);

// ---------------------------------------------------------------------------
// Delete (owner or admin only)
// ---------------------------------------------------------------------------

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = documentId(req);

    const outcome = await prisma.$transaction(async (tx) => {
      const { document } = await loadDocumentForManagement(tx, req.user, id, { lock: true });
      const now = new Date();

      await tx.document.update({
        where: { id: document.id },
        data: { deletedAt: now, deletedById: req.user.id },
      });
      const revoked = await tx.share.updateMany({
        where: { documentId: document.id, revokedAt: null },
        data: { revokedAt: now, revokedById: req.user.id },
      });

      await appendAudit(tx, {
        action: ACTIONS.DOCUMENT_DELETED,
        actorId: req.user.id,
        actorEmail: req.user.email,
        documentId: document.id,
        targetType: 'DOCUMENT',
        targetId: document.id,
        metadata: {
          originalName: document.originalName,
          revokedShares: revoked.count,
          sha256: document.sha256,
        },
      });

      return { storageKey: document.storageKey, revokedShares: revoked.count };
    });

    await storage.remove(outcome.storageKey).catch((error) => {
      // eslint-disable-next-line no-console
      console.error(
        JSON.stringify({ level: 'error', message: 'Failed to remove file', error: error.message })
      );
    });

    res.status(204).end();
  })
);

// ---------------------------------------------------------------------------
// Document audit trail (owner or admin only)
// ---------------------------------------------------------------------------

router.get(
  '/:id/audit',
  asyncHandler(async (req, res) => {
    const id = documentId(req);
    const { page, pageSize } = paginationSchema.parse(req.query);
    await loadDocumentForManagement(prisma, req.user, id);

    const [entries, total] = await Promise.all([
      prisma.auditLog.findMany({
        where: { documentId: id },
        orderBy: { seq: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.auditLog.count({ where: { documentId: id } }),
    ]);

    res.json({
      entries: entries.map(serialiseAuditRow),
      page,
      pageSize,
      total,
    });
  })
);

// ---------------------------------------------------------------------------
// Sharing
// ---------------------------------------------------------------------------

router.post(
  '/:id/shares',
  asyncHandler(async (req, res) => {
    const id = documentId(req);
    const { email, permission } = createShareSchema.parse(req.body);

    const outcome = await prisma.$transaction(async (tx) => {
      const { document } = await loadDocumentForManagement(tx, req.user, id, { lock: true });

      const recipient = await tx.user.findUnique({ where: { email } });
      if (!recipient) throw errors.notFound('No TrustVault account uses that email address');
      if (recipient.id === document.ownerId) {
        throw errors.badRequest('The owner already has full access to this document');
      }

      const existing = await tx.share.findFirst({
        where: { documentId: id, userId: recipient.id, revokedAt: null },
      });

      if (existing) {
        if (existing.permission === permission) {
          const share = await tx.share.findUnique({
            where: { id: existing.id },
            include: { user: { select: { id: true, email: true, name: true } } },
          });
          return { created: false, share };
        }
        const share = await tx.share.update({
          where: { id: existing.id },
          data: { permission },
          include: { user: { select: { id: true, email: true, name: true } } },
        });
        await appendAudit(tx, {
          action: ACTIONS.SHARE_PERMISSION_CHANGED,
          actorId: req.user.id,
          actorEmail: req.user.email,
          documentId: id,
          targetType: 'SHARE',
          targetId: share.id,
          metadata: {
            recipientId: recipient.id,
            recipientEmail: recipient.email,
            from: existing.permission,
            to: permission,
          },
        });
        return { created: false, share };
      }

      const share = await tx.share.create({
        data: {
          documentId: id,
          userId: recipient.id,
          permission,
          createdById: req.user.id,
        },
        include: { user: { select: { id: true, email: true, name: true } } },
      });

      await appendAudit(tx, {
        action: ACTIONS.DOCUMENT_SHARED,
        actorId: req.user.id,
        actorEmail: req.user.email,
        documentId: id,
        targetType: 'SHARE',
        targetId: share.id,
        metadata: {
          recipientId: recipient.id,
          recipientEmail: recipient.email,
          permission,
          shareId: share.id,
        },
      });
      return { created: true, share };
    });

    res.status(outcome.created ? 201 : 200).json({ share: serialiseShare(outcome.share) });
  })
);

router.patch(
  '/:id/shares/:shareId',
  asyncHandler(async (req, res) => {
    const id = documentId(req);
    const targetShareId = shareId(req);
    const { permission } = updateShareSchema.parse(req.body);

    const result = await prisma.$transaction(async (tx) => {
      await loadDocumentForManagement(tx, req.user, id, { lock: true });

      const share = await tx.share.findFirst({
        where: { id: targetShareId, documentId: id },
        include: { user: { select: { id: true, email: true, name: true } } },
      });
      if (!share || share.revokedAt) throw errors.notFound('Share not found');

      if (share.permission === permission) return { share, changed: false };

      const updated = await tx.share.update({
        where: { id: share.id },
        data: { permission },
        include: { user: { select: { id: true, email: true, name: true } } },
      });

      await appendAudit(tx, {
        action: ACTIONS.SHARE_PERMISSION_CHANGED,
        actorId: req.user.id,
        actorEmail: req.user.email,
        documentId: id,
        targetType: 'SHARE',
        targetId: share.id,
        metadata: {
          recipientId: share.userId,
          recipientEmail: share.user ? share.user.email : null,
          from: share.permission,
          to: permission,
        },
      });

      return { share: updated, changed: true };
    });

    res.json({ share: serialiseShare(result.share), changed: result.changed });
  })
);

router.delete(
  '/:id/shares/:shareId',
  asyncHandler(async (req, res) => {
    const id = documentId(req);
    const targetShareId = shareId(req);

    await prisma.$transaction(async (tx) => {
      await loadDocumentForManagement(tx, req.user, id, { lock: true });

      const share = await tx.share.findFirst({
        where: { id: targetShareId, documentId: id },
        include: { user: { select: { id: true, email: true, name: true } } },
      });
      if (!share || share.revokedAt) throw errors.notFound('Share not found');

      const now = new Date();
      await tx.share.update({
        where: { id: share.id },
        data: { revokedAt: now, revokedById: req.user.id },
      });

      await appendAudit(tx, {
        action: ACTIONS.DOCUMENT_SHARE_REVOKED,
        actorId: req.user.id,
        actorEmail: req.user.email,
        documentId: id,
        targetType: 'SHARE',
        targetId: share.id,
        metadata: {
          recipientId: share.userId,
          recipientEmail: share.user ? share.user.email : null,
          previousPermission: share.permission,
          revokedAt: now.toISOString(),
        },
      });
    });

    res.status(204).end();
  })
);

module.exports = router;
