# TrustVault threat model

This document describes what TrustVault protects, who it defends against, how each of the five
required guarantees is enforced, and what risk remains.

Scope: the application in this repository — Express API, PostgreSQL, private file storage, React
SPA, and the deployment configuration in `render.yaml`. Out of scope: the security of the hosting
provider, the user's browser, and the operational security of administrator credentials.

---

## 1. Assets

| Asset | Why it matters | Where it lives |
|-------|----------------|----------------|
| Document bytes | The confidential content users upload | Private local directory or private S3 bucket |
| Document metadata | Names, owners, sizes, hashes, timestamps | PostgreSQL `documents` |
| Share grants | Who may view/download what | PostgreSQL `shares` |
| Sessions | Proof of identity | `sessions` (hashed token) + HttpOnly cookie |
| Password hashes | Account credentials | `users.password_hash` (bcrypt) |
| Reset / verification codes | Temporary proof of mailbox control | `password_reset_tokens`, `email_verification_tokens` (hashed only) |
| Audit log | Evidence of who did what, and integrity of that evidence | `audit_logs` + `audit_chain_state` |
| Chain head | Anchor that makes tail deletion detectable | `audit_chain_state` |

## 2. Actors

| Actor | Capability | Goal |
|-------|------------|------|
| Anonymous internet user | Can reach the API and SPA | Read documents, enumerate IDs, brute force accounts |
| Authenticated user (no access) | Valid session, no share | Access another user's document by guessing/stealing an ID |
| View-only recipient | Active `VIEW` share | Obtain the original file, escalate to download |
| Download recipient | Active `DOWNLOAD` share | Keep access after revocation, exfiltrate data |
| Malicious recipient | Any share | Manage the document (re-share, delete), tamper with logs |
| Compromised user account | Stolen session/password | Move laterally across documents |
| Malicious administrator | `ADMIN` role | Read anything, cover tracks by editing the audit log |
| Attacker with DB access | Direct SQL or leaked backup | Modify/delete audit history, read metadata |
| Attacker with storage access | Direct filesystem or bucket access | Read document bytes |

Roles are not trusted from the client: registration always creates `USER`, and every privileged
route re-checks `req.user.role` from the database-backed session.

## 3. Trust boundaries

```
Browser ── HTTPS ──▶ Render TLS ──▶ Express ── Prisma ──▶ PostgreSQL
                                      │
                                      └── storage adapter ──▶ local disk / S3
```

- The browser is **untrusted**. All authorisation decisions happen server-side.
- The document ID, user ID, role, permission and any "canDownload" flag in the SPA are untrusted.
- The reverse proxy is trusted for the first hop only (`TRUST_PROXY=1`), so `req.protocol` and
  client IPs are meaningful without allowing arbitrary `X-Forwarded-For` spoofing from the client.
- PostgreSQL and storage credentials are trusted; the threat model assumes they are not exposed to
  the browser.

## 4. STRIDE analysis

| Threat | Example | Mitigation |
|--------|---------|------------|
| **Spoofing** | Stolen/forged session cookie; role escalation at registration | 256-bit random tokens, only SHA-256 stored; `HttpOnly`, `SameSite=Strict`, `Secure` in production; server-side expiry; role never accepted from the client; uniform login errors; bcrypt with dummy comparison for unknown accounts |
| **Tampering** | Edit document metadata; rewrite audit rows; change a share to `DOWNLOAD` | All writes go through authorised routes; permission re-read under `FOR UPDATE`; DB trigger blocks `UPDATE`/`DELETE` on `audit_logs`; hash chain detects content changes; chain-state comparison detects tail deletion |
| **Repudiation** | "I never viewed that file" | Every view/download/share/revoke/delete is appended to the hash chain with actor id, email, timestamp, document id and metadata |
| **Information disclosure** | Direct file URL; IDOR; view leaks original; error reveals existence; logs leak secrets | Files outside web root, `/storage/*` returns 404; every document route authorises; strangers get 404, not 403; `/view` never returns original bytes; no passwords/codes in logs; generic errors |
| **Denial of service** | Upload flood; login brute force; expensive verification | 25 MB upload cap; rate limits (600/15 min general, 20/15 min auth); upload type checks; verification is admin-only and paginated |
| **Elevation of privilege** | Recipient re-shares; user grants self admin; view→download | `loadDocumentForManagement` (owner/admin only); registration hard-codes `USER`; download requires `DOWNLOAD` on the share row; admin routes gated by `requireAdmin` |

## 5. Abuse cases mapped to the guarantees

### G1 — Authorisation on every request

*Abuse:* A signed-in user changes `/api/documents/<their-id>` to another UUID, or calls `/view`
directly with a guessed ID.

*Defence:* `loadDocumentAccess()` runs for every document-scoped route. It loads the document,
rejects soft-deleted rows, resolves owner/admin/share, and only then evaluates the required
permission. IDs are validated as UUIDs first; malformed IDs are `404`, not `500`. Strangers get
`404` so the API does not confirm that a document exists. Listing routes are scoped by the session
user, not by a client-supplied owner id.

*Residual:* An attacker who can observe traffic may still learn that *some* document exists from
timing or audit side effects; this is low impact.

### G2 — Re-check and immediate revocation

*Abuse:* A recipient saves `https://…/api/documents/<id>/download` while access is active and
replays it after the owner revokes the share. Or the owner revokes concurrently with an in-flight
download.

*Defence:* There are no presigned URLs, no redirects to storage and no permanent download links.
The download route opens a transaction, calls `loadDocumentAccess(..., { lock: true })`, which
locks the document row and the caller's active share row `FOR UPDATE`, and reads the permission
**after** the lock is acquired. A concurrent revocation either commits before the check (request
is denied) or waits for the lock (the already-authorised stream completes; no *new* access is
granted after revocation). Every later replay performs a fresh check and gets `404`.

*Residual:* A download that was fully authorised and already started before revocation completes.
This is unavoidable for any streaming system; the audit log records it, and the next request is
denied.

### G3 — View never implies download

*Abuse:* A `VIEW` recipient calls `/download`, or asks `/view` and tries to reconstruct the file
from the response.

*Defence:* `/view` requires `VIEW` but `/download` requires `DOWNLOAD`; a `VIEW` share receives
`403`. The view response contains metadata and, for text-like files only, a preview capped at
4,000 characters. Binary files get `preview: null`. The original bytes are never returned by the
view route, and the response is JSON (no `Content-Disposition: attachment`). The SPA hides the
download button, but the guarantee is enforced by the server regardless of the client.

*Residual:* A text file's first 4,000 characters are intentionally visible to a view-only user —
that is the meaning of "view". Sensitive binary formats (e.g. PDFs) are not rendered in-app.

### G4 — Owner/admin-only management

*Abuse:* A recipient with `DOWNLOAD` re-shares the document with a third party, changes another
recipient's permission, revokes the owner's grants, or deletes the document.

*Defence:* All management routes call `loadDocumentForManagement()`, which requires
`access.canManage` (owner or `ADMIN`). A recipient with an active share gets `403`; a stranger
gets `404`. Share IDs are scoped to the document (`findFirst({ id, documentId })`), so a share id
from another document cannot be used. The owner is prevented from being added as a recipient.

*Residual:* Administrators are intentionally superusers. Their actions are audited.

### G5 — Exactly-once, append-only, tamper-evident audit

*Abuse:* Skip an audit entry for a download; write two entries for one action; edit an entry's
actor; delete the last entries to hide an action.

*Defence:*

- `appendAudit()` is always called inside the same Prisma transaction as the action. A failed
  action rolls back its audit row; a committed action has exactly one row.
- The singleton `audit_chain_state` row is locked `FOR UPDATE`, serialising appends so two
  concurrent requests cannot claim the same sequence number or fork the chain.
- Sequence numbers are unique (`audit_logs_seq_key`), hashes are unique, and each entry commits to
  the previous hash.
- The database trigger rejects `UPDATE` and `DELETE` on `audit_logs` for every role, including the
  application role.
- Verification recomputes every hash and compares the final head with `audit_chain_state`;
  deleting the tail changes the head and is detected.
- Admin reads and verifications are themselves audited, so an administrator cannot inspect the log
  without leaving evidence.

*Residual:* The chain is **unkeyed**. An attacker who can write both `audit_logs` and
`audit_chain_state` (e.g. a compromised database superuser) can rewrite the whole history
consistently. See §7.

## 6. Additional controls

| Control | Implementation |
|---------|----------------|
| Password storage | bcrypt (cost 12), 12-char minimum, letter + number, predictable-password rejection |
| Session fixation | A new random token is issued on login; tokens are never derived from user input |
| Session replay after logout | Session row is deleted; old cookie returns 401 |
| CSRF | `SameSite=Strict` + origin/`Sec-Fetch-Site` check on state-changing methods |
| Clickjacking | `X-Frame-Options: DENY`, CSP `frame-ancestors 'none'` |
| XSS | React escaping, CSP `default-src 'self'`, no `dangerouslySetInnerHTML`, `nosniff` |
| MIME confusion | Allowlist + magic-byte verification; downloads forced to `application/octet-stream` |
| Path traversal | Client filenames are sanitised; storage keys are server-generated UUIDs |
| Upload bombs | 25 MB cap enforced before processing; empty files rejected |
| Error leakage | Central error handler returns stable codes/messages; stack traces only in development logs |
| Request tracing | `x-request-id` echoed and included in JSON logs; no secrets logged |
| Proxy spoofing | `trust proxy` is 1, not `true` |
| Rate limiting | Per-IP limits on the API and stricter limits on auth, reset and verification endpoints |
| Email verification | Single-use 6-digit code, bcrypt-hashed at rest; 10-minute expiry; 5-attempt cap; optional login gate (`REQUIRE_EMAIL_VERIFICATION`) |
| Password reset | Single-use 6-digit code, bcrypt-hashed at rest; 10-minute expiry; 5-attempt cap; previous codes invalidated; reset revokes all sessions and marks the email verified |
| Account enumeration | Forgot-password, reset and resend-verification return uniform responses and do not await mail delivery |
| SPA/API confusion | API 404 handler is registered before the SPA fallback; `/api/*` never returns HTML for unknown routes |
| Storage exposure | Storage root is outside `client/dist`; `/storage/*` is a hard 404; S3 objects are private and SSE-encrypted |

## 7. Residual risks and recommended hardening

1. **Unkeyed audit chain.** A database superuser can rewrite history. Recommended: sign the head
   hash with a key held outside the database (KMS/HSM), or publish the head to an append-only
   external sink (e.g. a separate log account) at intervals. Even with the current design, an
   attacker must rewrite *every* subsequent row and the state row, and any off-box backup or
   previously published head will reveal the divergence.
2. **No MFA.** Email verification and single-use 6-digit password reset are implemented, but
   possession of the password (or a compromised mailbox) is still sufficient for access. Recommended:
   TOTP/WebAuthn for administrators and, optionally, for all users. If SMTP is not configured,
   production refuses to write reset/verification codes to logs; the email simply cannot be delivered
   until `SMTP_*` is configured. (Local development prints the code to the console instead.)
3. **No antivirus / content disarm.** Malicious files are stored and served as attachments.
   Recommended: scan on upload with ClamAV or a cloud scanner, quarantine on detection, and record
   the scan result in the audit metadata.
4. **Local storage is single-node.** Multi-instance deployments must use S3. Render's local
   filesystem is ephemeral.
5. **No per-user storage quota.** A compromised account can consume disk/bucket space up to the
   provider limit. Recommended: quota table + enforcement at upload.
6. **Administrator superuser.** By design, admins can read any document. If that is unacceptable,
   introduce document-level encryption with owner-held keys, or split the admin role into
   "auditor" (read logs) and "support" (manage accounts only).
7. **Timing side channels.** Login uses a dummy bcrypt comparison, but share/ID lookups still have
   small timing differences. Impact is low because existence is already hidden with 404s.
8. **Audit verification is O(n).** On very large logs, run it as a background job and anchor the
   head externally rather than verifying synchronously.
9. **Backups.** PostgreSQL and object storage must be backed up together; restoring one without the
   other breaks document access. Audit backups should be write-once where possible.

## 8. Verification matrix

| Property | Test(s) |
|----------|---------|
| Anonymous rejection | `tests/auth.test.js`, `tests/documents.test.js` |
| IDOR / enumeration resistance | `tests/documents.test.js` (G1), `tests/permissions.test.js` |
| Immediate revocation for saved URLs | `tests/documents.test.js` (G2) |
| View cannot download | `tests/documents.test.js` (G3) |
| Owner/admin-only management | `tests/permissions.test.js` (G4) |
| Exactly-once audit entries | `tests/audit.test.js` |
| Hash-chain links and verification | `tests/audit.test.js` |
| DB-level append-only trigger | `tests/audit.test.js` |
| Tamper and tail-deletion detection | `tests/audit.test.js` |
| Concurrent appends produce one chain | `tests/audit.test.js` |
| Password hashing, cookie flags, session replay/expiry | `tests/auth.test.js` |
| Email verification, hashed single-use codes, expiry, attempt cap, replay, reset session revocation, verification gate | `tests/email-auth.test.js` |
| Security headers, MIME spoofing, traversal, oversized uploads | `tests/security.test.js` |

Run everything with:

```bash
npm test
npm run audit:verify
```

## 9. Incident response sketch

1. **Suspected compromise:** rotate `S3_*`, database and `ADMIN_PASSWORD` credentials; invalidate
   all sessions (`DELETE FROM sessions;`); review `ADMIN_AUDIT_*` and `USER_LOGIN_FAILED` entries.
2. **Suspected audit tampering:** run `npm run audit:verify`; compare the reported head hash with
   any externally stored head or backup; preserve the database and storage snapshots before
   remediation.
3. **Lost file / storage inconsistency:** the stored SHA-256 is checked on every view/download; a
   mismatch blocks access, returns `500`, and appends `DOCUMENT_INTEGRITY_FAILED` with expected and
   actual digests.
4. **Revocation emergency:** revoke the specific share (immediate) or soft-delete the document
   (revokes all shares and removes the object). Both are audited.
