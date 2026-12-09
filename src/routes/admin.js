'use strict';

const express = require('express');
const prisma = require('../db');
const { asyncHandler, errors } = require('../errors');
const { requireAdmin } = require('../middleware/security');
const { ACTIONS, appendAudit, verifyAuditChain, serialiseAuditRow } = require('../services/audit');
const { auditQuerySchema, paginationSchema } = require('../validation');

const router = express.Router();
router.use(requireAdmin);

function buildAuditWhere(query) {
  const where = {};
  if (query.action) where.action = query.action;
  if (query.actorId) where.actorId = query.actorId;
  if (query.documentId) where.documentId = query.documentId;
  if (query.from || query.to) {
    where.createdAt = {};
    if (query.from) where.createdAt.gte = new Date(query.from);
    if (query.to) where.createdAt.lte = new Date(query.to);
  }
  return where;
}

router.get(
  '/stats',
  asyncHandler(async (req, res) => {
    const [users, documents, deletedDocuments, activeShares, auditEntries] = await Promise.all([
      prisma.user.count(),
      prisma.document.count({ where: { deletedAt: null } }),
      prisma.document.count({ where: { deletedAt: { not: null } } }),
      prisma.share.count({ where: { revokedAt: null } }),
      prisma.auditLog.count(),
    ]);

    res.json({ users, documents, deletedDocuments, activeShares, auditEntries });
  })
);

router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const { page, pageSize } = paginationSchema.parse(req.query);
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          emailVerifiedAt: true,
          createdAt: true,
          _count: { select: { documents: true, shares: true, sessions: true } },
        },
      }),
      prisma.user.count(),
    ]);

    res.json({
      users: users.map((user) => ({
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        emailVerifiedAt: user.emailVerifiedAt,
        createdAt: user.createdAt,
        documents: user._count.documents,
        sharesReceived: user._count.shares,
        sessions: user._count.sessions,
      })),
      page,
      pageSize,
      total,
    });
  })
);

router.get(
  '/documents',
  asyncHandler(async (req, res) => {
    const { page, pageSize } = paginationSchema.parse(req.query);
    const [documents, total] = await Promise.all([
      prisma.document.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          owner: { select: { id: true, email: true, name: true } },
          _count: { select: { shares: { where: { revokedAt: null } } } },
        },
      }),
      prisma.document.count(),
    ]);

    res.json({
      documents: documents.map((document) => ({
        id: document.id,
        originalName: document.originalName,
        mimeType: document.mimeType,
        sizeBytes: document.sizeBytes,
        sha256: document.sha256,
        createdAt: document.createdAt,
        deletedAt: document.deletedAt,
        owner: document.owner,
        activeShareCount: document._count.shares,
      })),
      page,
      pageSize,
      total,
    });
  })
);

router.get(
  '/audit',
  asyncHandler(async (req, res) => {
    const query = auditQuerySchema.parse(req.query);
    const where = buildAuditWhere(query);

    const result = await prisma.$transaction(async (tx) => {
      const [entries, total] = await Promise.all([
        tx.auditLog.findMany({
          where,
          orderBy: { seq: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
          include: { document: { select: { originalName: true } } },
        }),
        tx.auditLog.count({ where }),
      ]);

      await appendAudit(tx, {
        action: ACTIONS.ADMIN_AUDIT_VIEWED,
        actorId: req.user.id,
        actorEmail: req.user.email,
        targetType: 'AUDIT_LOG',
        targetId: null,
        metadata: {
          filters: {
            action: query.action || null,
            actorId: query.actorId || null,
            documentId: query.documentId || null,
            from: query.from || null,
            to: query.to || null,
            page: query.page,
            pageSize: query.pageSize,
          },
        },
      });

      return { entries, total };
    });

    res.json({
      entries: result.entries.map((entry) => ({
        ...serialiseAuditRow(entry),
        documentName: entry.document ? entry.document.originalName : null,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total: result.total,
    });
  })
);

router.get(
  '/audit/verify',
  asyncHandler(async (req, res) => {
    // REPEATABLE READ gives verification a consistent snapshot even while new
    // entries are being appended by other requests.
    const result = await prisma.$transaction(
      async (tx) => verifyAuditChain(tx),
      { isolationLevel: 'RepeatableRead' }
    );

    await prisma.$transaction(async (tx) => {
      await appendAudit(tx, {
        action: ACTIONS.ADMIN_AUDIT_VERIFIED,
        actorId: req.user.id,
        actorEmail: req.user.email,
        targetType: 'AUDIT_LOG',
        targetId: null,
        metadata: {
          valid: result.valid,
          checked: result.checked,
          headSeq: result.headSeq,
          headHash: result.headHash,
          reason: result.reason || null,
        },
      });
    });

    res.json({ verification: result });
  })
);

router.get(
  '/audit/:seq',
  asyncHandler(async (req, res) => {
    if (!/^\d{1,18}$/.test(req.params.seq)) throw errors.notFound('Audit entry not found');
    const seq = BigInt(req.params.seq);
    if (seq <= 0n) throw errors.notFound('Audit entry not found');
    const entry = await prisma.auditLog.findUnique({
      where: { seq },
      include: { document: { select: { originalName: true } } },
    });
    if (!entry) throw errors.notFound('Audit entry not found');
    res.json({
      entry: {
        ...serialiseAuditRow(entry),
        documentName: entry.document ? entry.document.originalName : null,
      },
    });
  })
);

module.exports = router;
