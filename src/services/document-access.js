'use strict';

const { errors } = require('../errors');

/**
 * Central document authorisation routine.
 *
 * It is called for every document-scoped request — listing details, viewing,
 * downloading, sharing, revoking and deleting — so a document id from the
 * client is never trusted on its own.
 *
 * When `lock` is true the document row (and the caller's share row) are locked
 * FOR UPDATE until the surrounding transaction commits. That closes the race
 * between a permission check and a concurrent revocation or deletion.
 */
async function loadDocumentAccess(tx, user, documentId, requiredPermission, options = {}) {
  const { lock = false } = options;

  const document = await tx.document.findUnique({
    where: { id: documentId },
    include: { owner: { select: { id: true, email: true, name: true } } },
  });
  if (!document || document.deletedAt) throw errors.notFound('Document not found');

  let lockedDocument = null;
  if (lock) {
    const rows = await tx.$queryRaw`
      SELECT id, deleted_at FROM documents WHERE id = ${documentId}::uuid FOR UPDATE
    `;
    lockedDocument = rows[0];
    if (!lockedDocument || lockedDocument.deleted_at) {
      throw errors.notFound('Document not found');
    }
  }

  const isOwner = document.ownerId === user.id;
  const isAdmin = user.role === 'ADMIN';

  if (isOwner || isAdmin) {
    return {
      document,
      share: null,
      access: {
        level: isOwner ? 'OWNER' : 'ADMIN',
        permission: 'DOWNLOAD',
        isOwner,
        isAdmin,
        canManage: true,
        canView: true,
        canDownload: true,
      },
    };
  }

  let share = await tx.share.findFirst({
    where: { documentId, userId: user.id, revokedAt: null },
    orderBy: { createdAt: 'desc' },
  });

  if (lock && share) {
    const rows = await tx.$queryRaw`
      SELECT id, permission, revoked_at FROM shares WHERE id = ${share.id}::uuid FOR UPDATE
    `;
    const lockedShare = rows[0];
    if (!lockedShare || lockedShare.revoked_at) {
      throw errors.notFound('Document not found');
    }
    // Use the permissions as they exist *now*, after acquiring the lock.
    share = { ...share, permission: lockedShare.permission, revokedAt: lockedShare.revoked_at };
  }

  if (!share) throw errors.notFound('Document not found');

  if (requiredPermission === 'DOWNLOAD' && share.permission !== 'DOWNLOAD') {
    throw errors.forbidden('View-only access cannot download this document');
  }

  return {
    document,
    share,
    access: {
      level: share.permission,
      permission: share.permission,
      isOwner: false,
      isAdmin: false,
      canManage: false,
      canView: true,
      canDownload: share.permission === 'DOWNLOAD',
    },
  };
}

/**
 * Management operations (share/revoke/delete) are restricted to the document
 * owner and administrators. A recipient with an active share gets 403; a
 * stranger gets 404 so document existence is not disclosed.
 */
async function loadDocumentForManagement(tx, user, documentId, options = {}) {
  const result = await loadDocumentAccess(tx, user, documentId, 'VIEW', options);
  if (!result.access.canManage) {
    throw errors.forbidden('Only the owner or an administrator can manage this document');
  }
  return result;
}

function serialiseDocument(document, access, extra = {}) {
  return {
    id: document.id,
    ownerId: document.ownerId,
    owner: document.owner
      ? { id: document.owner.id, email: document.owner.email, name: document.owner.name }
      : undefined,
    originalName: document.originalName,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    sha256: document.sha256,
    createdAt: document.createdAt,
    deletedAt: document.deletedAt || null,
    access,
    ...extra,
  };
}

function serialiseShare(share) {
  return {
    id: share.id,
    documentId: share.documentId,
    permission: share.permission,
    createdAt: share.createdAt,
    updatedAt: share.updatedAt,
    revokedAt: share.revokedAt || null,
    recipient: share.user
      ? { id: share.user.id, email: share.user.email, name: share.user.name }
      : undefined,
  };
}

module.exports = {
  loadDocumentAccess,
  loadDocumentForManagement,
  serialiseDocument,
  serialiseShare,
};
