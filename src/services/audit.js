'use strict';

const crypto = require('crypto');
const prisma = require('../db');

const GENESIS_HASH = '0'.repeat(64);
const AUDIT_HASH_VERSION = 1;
const CHAIN_STATE_ID = 1;

const ACTIONS = Object.freeze({
  USER_REGISTERED: 'USER_REGISTERED',
  USER_LOGIN: 'USER_LOGIN',
  USER_LOGIN_FAILED: 'USER_LOGIN_FAILED',
  USER_LOGOUT: 'USER_LOGOUT',
  USER_ROLE_CHANGED: 'USER_ROLE_CHANGED',
  USER_EMAIL_VERIFICATION_REQUESTED: 'USER_EMAIL_VERIFICATION_REQUESTED',
  USER_EMAIL_VERIFIED: 'USER_EMAIL_VERIFIED',
  USER_PASSWORD_RESET_REQUESTED: 'USER_PASSWORD_RESET_REQUESTED',
  USER_PASSWORD_RESET: 'USER_PASSWORD_RESET',
  DOCUMENT_UPLOADED: 'DOCUMENT_UPLOADED',
  DOCUMENT_VIEWED: 'DOCUMENT_VIEWED',
  DOCUMENT_DOWNLOADED: 'DOCUMENT_DOWNLOADED',
  DOCUMENT_SHARED: 'DOCUMENT_SHARED',
  SHARE_PERMISSION_CHANGED: 'SHARE_PERMISSION_CHANGED',
  DOCUMENT_SHARE_REVOKED: 'DOCUMENT_SHARE_REVOKED',
  DOCUMENT_DELETED: 'DOCUMENT_DELETED',
  DOCUMENT_INTEGRITY_FAILED: 'DOCUMENT_INTEGRITY_FAILED',
  ADMIN_AUDIT_VIEWED: 'ADMIN_AUDIT_VIEWED',
  ADMIN_AUDIT_VERIFIED: 'ADMIN_AUDIT_VERIFIED',
});

/**
 * Deterministic JSON serialisation. PostgreSQL jsonb does not preserve key
 * order, so hashes must be computed over a canonical representation.
 */
function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys
    .filter((key) => value[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(',')}}`;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function normaliseMetadata(metadata) {
  if (metadata === undefined || metadata === null) return null;
  return JSON.parse(JSON.stringify(metadata));
}

function buildPayload(entry) {
  return {
    v: AUDIT_HASH_VERSION,
    seq: String(entry.seq),
    action: entry.action,
    actorId: entry.actorId ?? null,
    actorEmail: entry.actorEmail ?? null,
    documentId: entry.documentId ?? null,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    metadata: entry.metadata ?? null,
    createdAt: new Date(entry.createdAt).toISOString(),
    prevHash: entry.prevHash,
  };
}

function computeEntryHash(entry) {
  return sha256(stableStringify(buildPayload(entry)));
}

/**
 * Appends exactly one entry to the audit chain.
 *
 * Must be called with a Prisma interactive-transaction client so the audit
 * entry commits atomically with the action it describes. The chain-state row
 * is locked FOR UPDATE, which serialises concurrent appends and guarantees
 * that every entry links to exactly one predecessor.
 */
async function appendAudit(tx, entry) {
  if (!tx || typeof tx.$queryRaw !== 'function') {
    throw new Error('appendAudit requires a Prisma transaction client');
  }

  const action = entry.action;
  if (!action || typeof action !== 'string') {
    throw new Error('appendAudit requires an action');
  }

  await tx.$executeRaw`
    INSERT INTO audit_chain_state (id, seq, last_hash, updated_at)
    VALUES (${CHAIN_STATE_ID}, 0, ${GENESIS_HASH}, now())
    ON CONFLICT (id) DO NOTHING
  `;

  const stateRows = await tx.$queryRaw`
    SELECT seq, last_hash FROM audit_chain_state WHERE id = ${CHAIN_STATE_ID} FOR UPDATE
  `;
  const state = stateRows[0];
  if (!state) throw new Error('Audit chain state is unavailable');

  const seq = BigInt(state.seq) + 1n;
  const prevHash = state.last_hash;
  const createdAt = new Date();
  const metadata = normaliseMetadata(entry.metadata);

  const payload = {
    seq,
    action,
    actorId: entry.actorId ?? null,
    actorEmail: entry.actorEmail ?? null,
    documentId: entry.documentId ?? null,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    metadata,
    createdAt,
    prevHash,
  };

  const hash = computeEntryHash(payload);

  const created = await tx.auditLog.create({
    data: {
      seq,
      action,
      actorId: payload.actorId,
      actorEmail: payload.actorEmail,
      documentId: payload.documentId,
      targetType: payload.targetType,
      targetId: payload.targetId,
      metadata,
      createdAt,
      prevHash,
      hash,
    },
  });

  await tx.auditChainState.update({
    where: { id: CHAIN_STATE_ID },
    data: { seq, lastHash: hash },
  });

  return created;
}

function serialiseAuditRow(row) {
  return {
    id: row.id.toString(),
    seq: row.seq.toString(),
    action: row.action,
    actorId: row.actorId,
    actorEmail: row.actorEmail,
    documentId: row.documentId,
    targetType: row.targetType,
    targetId: row.targetId,
    metadata: row.metadata,
    createdAt: row.createdAt,
    prevHash: row.prevHash,
    hash: row.hash,
  };
}

/**
 * Recomputes the entire hash chain from genesis. Returns the first broken
 * entry (if any) rather than throwing, so admins get an actionable report.
 */
async function verifyAuditChain(db = prisma, { maxEntries = 100000 } = {}) {
  let cursor = 0n;
  let expectedSeq = 1n;
  let previousHash = GENESIS_HASH;
  let checked = 0;
  let lastRow = null;

  const pageSize = 250;

  while (checked < maxEntries) {
    const rows = await db.auditLog.findMany({
      where: { seq: { gt: cursor } },
      orderBy: { seq: 'asc' },
      take: pageSize,
    });
    if (rows.length === 0) break;

    for (const row of rows) {
      checked += 1;
      if (row.seq !== expectedSeq) {
        return {
          valid: false,
          checked,
          firstInvalidSeq: row.seq.toString(),
          reason: `Sequence gap: expected ${expectedSeq}, found ${row.seq}`,
          headSeq: previousHash === GENESIS_HASH ? '0' : (expectedSeq - 1n).toString(),
          headHash: previousHash,
        };
      }
      if (row.prevHash !== previousHash) {
        return {
          valid: false,
          checked,
          firstInvalidSeq: row.seq.toString(),
          reason: 'Previous hash pointer does not match the preceding entry',
          headSeq: (expectedSeq - 1n).toString(),
          headHash: previousHash,
        };
      }
      const recomputed = computeEntryHash(row);
      if (recomputed !== row.hash) {
        return {
          valid: false,
          checked,
          firstInvalidSeq: row.seq.toString(),
          reason: 'Entry contents do not match the recorded hash',
          expectedHash: recomputed,
          recordedHash: row.hash,
          headSeq: (expectedSeq - 1n).toString(),
          headHash: previousHash,
        };
      }
      previousHash = row.hash;
      cursor = row.seq;
      expectedSeq += 1n;
      lastRow = row;
    }

    if (rows.length < pageSize) break;
  }

  if (checked >= maxEntries) {
    const more = await db.auditLog.count({ where: { seq: { gt: cursor } } });
    if (more > 0) {
      return {
        valid: false,
        checked,
        reason: `Verification limit of ${maxEntries} entries reached before the end of the chain`,
        headSeq: lastRow ? lastRow.seq.toString() : '0',
        headHash: previousHash,
      };
    }
  }

  const state = await db.auditChainState.findUnique({ where: { id: CHAIN_STATE_ID } });
  if (!state) {
    return {
      valid: false,
      checked,
      reason: 'Audit chain state row is missing',
      headSeq: lastRow ? lastRow.seq.toString() : '0',
      headHash: previousHash,
    };
  }
  if (BigInt(state.seq) !== BigInt(checked) || state.lastHash !== previousHash) {
    return {
      valid: false,
      checked,
      reason: 'Audit chain head does not match the chain state record',
      chainStateSeq: state.seq.toString(),
      chainStateHash: state.lastHash,
      headSeq: lastRow ? lastRow.seq.toString() : '0',
      headHash: previousHash,
    };
  }

  return {
    valid: true,
    checked,
    headSeq: lastRow ? lastRow.seq.toString() : '0',
    headHash: previousHash,
    verifiedAt: new Date().toISOString(),
  };
}

module.exports = {
  ACTIONS,
  GENESIS_HASH,
  AUDIT_HASH_VERSION,
  appendAudit,
  verifyAuditChain,
  computeEntryHash,
  stableStringify,
  serialiseAuditRow,
  sha256,
};
