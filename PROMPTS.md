# AI-assisted development log (`PROMPTS.md`)

TrustVault was built with an AI coding assistant. This file records **how** the assistant was
used: the prompts that shaped the system, the decisions they produced, and the points where human
review overrode or corrected the output. It is intentionally a engineering log, not a transcript
of every keystroke.

---

## 1. Ground rules used for every prompt

These constraints were included (explicitly or implicitly) in each session:

1. **Server-side enforcement only.** Never rely on the React UI to hide or allow an action.
   Every document request must resolve the session user and re-check the database.
2. **No permanent file URLs.** Downloads must stream through the API after an authorisation check.
   No presigned URLs, no public bucket, no files inside the web root.
3. **Audit in the same transaction.** If the action commits, exactly one audit entry commits with
   it; if the action fails, no entry remains.
4. **PostgreSQL is the source of truth** for permissions, roles, session expiry and the audit
   chain. The client is untrusted.
5. **Production defaults are secure.** `Secure` cookies in production, `SameSite=Strict`, bcrypt,
   helmet, rate limits, private storage.
6. **Every security claim must have a test.** A guarantee that is not exercised by Jest/Supertest
   is treated as unproven.

---

## 2. Prompt log by phase

### Phase 1 — Stack and data model

> "Design a PostgreSQL/Prisma schema for users, sessions, documents, shares and an append-only
> audit log. Users have USER/ADMIN roles. Shares have VIEW or DOWNLOAD permission and must keep
> revocation history. Enforce at most one active share per document/recipient. The audit log must
> support a global SHA-256 hash chain with a singleton state row. Add a migration with any
> invariants Prisma cannot express."

Key outcomes:

- `Share` uses `revoked_at` rather than deleting rows, preserving history.
- A **partial unique index** `ON shares(document_id, user_id) WHERE revoked_at IS NULL` enforces
  one active grant while allowing re-sharing after revocation.
- `AuditChainState` is a one-row table (`id = 1`) with `seq` and `last_hash`.
- The migration adds a **genesis row**, a 64-character hash-shape `CHECK`, and a trigger that
  raises on `UPDATE`/`DELETE` of `audit_logs`.
- Decision: soft-delete documents (`deleted_at`) instead of hard-deleting, so audit rows keep a
  valid document reference and deletion is itself auditable.

### Phase 2 — Sessions and authentication

> "Implement email/password auth with bcrypt and server-side sessions. Store only a hash of a
> 256-bit random session token. Use an HttpOnly, SameSite=Strict cookie. Ensure logout invalidates
> the session even if the old cookie is replayed. Make login errors indistinguishable for unknown
> accounts and wrong passwords, including timing."

Key outcomes:

- Custom session service instead of `express-session`: the cookie carries a random token; the DB
  stores `SHA-256(token)`. A database leak yields no usable session.
- Login uses a dummy bcrypt comparison when the account does not exist, so response timing does
  not reveal account existence.
- Registration accepts only `name`, `email`, `password`; the role is hard-coded to `USER`.
- Deliberate correction during review: added a test that replaying the pre-logout cookie returns
  `401`, and a test that a client-supplied `role: 'ADMIN'` is ignored.

### Phase 3 — Access control (G1–G4)

> "Create a single authorisation service used by every document route. It must distinguish owner,
> admin, recipient and stranger, support VIEW vs DOWNLOAD, and optionally lock the document and
> share rows `FOR UPDATE` so revocation cannot race a download. Strangers must receive 404, not
> 403, so document existence is not disclosed."

Key outcomes:

- `loadDocumentAccess(tx, user, documentId, requiredPermission, { lock })` is the only place that
  decides access.
- `loadDocumentForManagement` wraps it and requires `canManage` (owner or admin) for share,
  revoke and delete.
- With `lock: true`, the service runs `SELECT ... FROM documents ... FOR UPDATE` and
  `SELECT ... FROM shares ... FOR UPDATE`, then re-reads the permission from the locked row.
- View/download routes execute authorisation, storage read, hash check and audit append inside one
  interactive transaction.
- Deliberate correction: the first draft returned `403` to strangers; this was changed to `404`
  and a test was added for both nonexistent and unauthorised IDs.

### Phase 4 — View vs download (G3)

> "A VIEW recipient must be able to see something useful without ever receiving the original
> file. Return metadata and a bounded text preview from the view endpoint; return `preview: null`
> for binary types. The download endpoint must require DOWNLOAD, set attachment headers, and use
> no-store caching. Never redirect to storage."

Key outcomes:

- `/view` returns JSON: document metadata, access level, and for text-like MIME types at most
  4,000 characters (`textPreview`). It never sets `Content-Disposition: attachment`.
- `/download` returns `application/octet-stream`, `Content-Disposition: attachment`,
  `Cache-Control: private, no-store`, and `X-Content-Type-Options: nosniff`.
- Both routes verify the stored SHA-256 before responding. A mismatch writes
  `DOCUMENT_INTEGRITY_FAILED` and blocks the response.
- Trade-off documented in `THREATS.md`: a view-only user can read the first 4,000 characters of a
  text file; that is the intended meaning of "view", and binary files expose no preview.

### Phase 5 — Audit hash chain (G5)

> "Implement an append-only audit log with a SHA-256 hash chain. Serialise concurrent writers with
> a locked singleton state row. Canonicalise JSON so jsonb key reordering does not break hashes.
> Provide a verifier that detects modified entries, deleted tail entries and sequence gaps."

Key outcomes:

- `stableStringify` sorts keys recursively; hashes are computed over a fixed payload shape with a
  version field (`v: 1`).
- `appendAudit` locks `audit_chain_state` `FOR UPDATE`, computes `seq + 1`, inserts, and updates the
  head — all inside the caller's transaction.
- `verifyAuditChain` pages through rows in `seq` order, checks contiguity, `prev_hash` links,
  recomputed hashes, and finally compares the head with the state row.
- The database trigger blocks `UPDATE`/`DELETE`, but the verifier still catches privileged
  tampering (tested by temporarily disabling the trigger).
- Deliberate correction: an early test expected a revocation audit entry before the revoke
  happened; the test was reordered to match reality (revocation is audited at revoke time), not
  the implementation changed to satisfy a bad test.

### Phase 6 — Private storage and uploads

> "Store files privately. Local mode must live outside the web root and must not be reachable by
> URL. S3 mode must be private, encrypted and lazily loaded. Validate extension, MIME type and
> magic bytes; sanitise filenames; cap size at 25 MB."

Key outcomes:

- `storage.js` exposes `put/get/remove`; the S3 SDK is `require`d lazily so local development
  needs no AWS credentials.
- `/storage/*` is explicitly mapped to `404` in `app.js`.
- Uploads are named `documents/<uuid>`; the original name is metadata only.
- Magic-byte checks reject a `.png` whose bytes are not a PNG, and an `.html` upload is rejected
  outright.
- A failed database insert removes the just-written object (compensating cleanup).

### Phase 7 — Frontend

> "Build a React + Vite + Tailwind SPA with cookie-based auth, an owned/shared dashboard, drag and
> drop upload, a document page with view/download/sharing/audit, and an admin console for stats,
> users, documents, the global audit log and chain verification. Make the permission differences
> visible, but never rely on the UI for security."

Key outcomes:

- `fetch` wrapper uses `credentials: 'include'`, dispatches a global `unauthorized` event on 401,
  and downloads blobs through the API (no direct storage URLs).
- The document page calls `/view` only when the user explicitly opens the preview, so a metadata
  fetch is not mislabelled as a view in the audit log.
- View-only documents show a disabled download control with an explanation, while the server
  remains the enforcement point.
- Admin console distinguishes overview, audit, users and documents, and surfaces chain-verification
  results including the first invalid sequence.
- Review correction: replaced an invalid Tailwind arbitrary-value background image with a plain
  CSS `background-image` rule, and removed a toast claim that uploads are "encrypted at rest"
  because local storage is private but not application-level encrypted.

### Phase 8 — Tests

> "Write Jest + Supertest tests against a dedicated test database. Cover auth, IDOR, G1–G5,
> immediate revocation, view-vs-download, owner/admin management, exactly-once audit, tamper
> detection, concurrent appends, upload hardening and headers. Reset the database before each
> test, including the audit chain state. Refuse to run against a non-test database."

Key outcomes:

- `tests/global-setup.js` applies migrations with `prisma migrate deploy` and aborts unless the
  database name contains `test`.
- `tests/setup-db.js` truncates all tables (allowed; the trigger is row-level and TRUNCATE is not
  blocked) and re-seeds the genesis state before each test.
- Tamper tests disable the immutable trigger explicitly, perform the modification, then re-enable
  it in a `finally` block.
- Initial suite: 37 tests across 5 files, all passing (expanded in Phase 10).

### Phase 9 — Deployment and documentation

> "Add a Render blueprint with a Postgres database, production env defaults, health checks and
> private S3 storage. Write README, THREATS and PROMPTS. Add a CI workflow that runs the tests
> against a Postgres service."

Key outcomes:

- `render.yaml` sets `COOKIE_SECURE=true`, `TRUST_PROXY=1`, `STORAGE_DRIVER=s3`, and marks
  credentials as `sync: false`.
- The start command applies migrations and runs the idempotent seed before starting Express.
- Config now auto-adds `RENDER_EXTERNAL_URL` to allowed origins, so same-origin browser requests
  work before `APP_ORIGIN` is configured.
- CI uses a PostgreSQL service container and runs `npm ci`, client install/build, and `npm test`.

### Phase 10 — Email verification and password reset

> "Add a forgot-password link that emails a reset link, plus email verification and the
> authorisation around them. Use methods that fit the existing stack: bcrypt, server-side sessions,
> Prisma/PostgreSQL, and no third-party auth service. Tokens must be random, hashed at rest,
> single-use, expire quickly, and every security event must be audited. Responses must not reveal
> whether an account exists. Make the frontend handle the link routes. Cover the whole flow with
> tests."

Key outcomes:

- New `PasswordResetToken` and `EmailVerificationToken` models store only the SHA-256 hash of a
  256-bit random token, with `expires_at` and `used_at`. A reset token lives for 30 minutes; a
  verification token for 24 hours. (Phase 11 replaced these links with 6-digit codes.)
- Requesting a new link invalidates older unused links. Consuming a token uses a conditional
  `updateMany` so concurrent requests cannot both use it.
- A successful reset rotates the bcrypt hash, revokes every session for the account, consumes the
  token, and marks the email verified (receiving the link proves mailbox control).
- Forgot-password and resend-verification always return the same message for known and unknown
  addresses, and production mail delivery is not awaited by the HTTP response.
- Optional `REQUIRE_EMAIL_VERIFICATION=true` blocks login until the link is opened; registration in
  that mode does not issue a session.
- Nodemailer is wired to `SMTP_*`; without SMTP the link is printed to the API console for local
  development and captured in an in-memory outbox for tests.
- New SPA routes `/forgot-password`, `/reset-password` and `/verify-email`, a "Forgot password?"
  link on the login form, a resend-control, and a dashboard banner for unverified accounts.
- Audit actions added: `USER_EMAIL_VERIFICATION_REQUESTED`, `USER_EMAIL_VERIFIED`,
  `USER_PASSWORD_RESET_REQUESTED`, `USER_PASSWORD_RESET`.
- Final suite: 45 tests across 6 files, all passing.

### Phase 11 — Replace email links with 6-digit OTP codes

> "Replace the password-reset and email-verification links with 6-digit codes emailed to the user.
> Keep the same security properties: hashed at rest, single-use, short expiry, attempt limits,
> generic responses, full auditing, and tests. The frontend should accept the email + code and
> finish the flow without a link."

Key outcomes:

- Emails now contain a 6-digit code instead of a URL. Both flows keep a 10-minute expiry.
- Codes are bcrypt-hashed at rest, allow at most 5 attempts, and are consumed with a conditional
  `updateMany` so concurrent requests cannot both succeed.
- `POST /reset-password` now takes `{email, code, password}`; `POST /verify-email` takes
  `{email, code}`. Unknown addresses still receive a uniform error and a dummy bcrypt comparison.
- The SPA gained code-entry screens and a resend control; the reset page accepts `?email=…`.
- Removed the administrator bootstrap values from `render.yaml` and `.env.example` so a normal
  registration-only deployment is the default; the seed remains available as an opt-in.
- Final suite: 46 tests across 6 files, all passing.

---

## 3. What was reviewed or changed by hand

AI output was not accepted blindly. Notable human corrections:

| Area | Issue found | Fix |
|------|-------------|-----|
| Stranger access | Initially returned `403`, disclosing document existence | Return `404` for strangers; tests assert it |
| Audit test | Expected revocation before revoking | Reordered the test to match the real action sequence |
| View endpoint | Risk of returning the original file | Restricted to metadata + bounded text preview only |
| Frontend copy | Claimed "encrypted at rest" for local storage | Reworded to "private object storage" + integrity fingerprint |
| Tailwind | Invalid arbitrary-value data URL in a component class | Replaced with a plain CSS rule |
| Admin audit IDs | `BigInt(req.params.seq)` could throw on junk input | Added a digits-only regex before parsing |
| Error output | Prisma logged expected trigger errors during tests | Disabled Prisma error logging in `NODE_ENV=test` |
| CORS on Render | `APP_ORIGIN` would not be set on first deploy | Auto-add `RENDER_EXTERNAL_URL` to allowed origins |
| API caching | Dynamic endpoints could be cached by a proxy | Added `Cache-Control: no-store` to all `/api` responses |

---

## 4. Prompting patterns that worked well

- **State the invariant, not the implementation.** "A view must never grant a download" produced a
  better design than "hide the download button when permission is VIEW".
- **Ask for the failure mode.** "What happens if revocation races an in-flight download?" led to
  row locking and the documented residual risk.
- **Require a test with each guarantee.** This kept the audit and permission logic honest.
- **Separate policy from mechanism.** Describing *who may do what* first, then asking for the
  transaction/locking mechanism, avoided permission logic leaking into routes.
- **Ask explicitly for adversarial review.** "Find a way to bypass each guarantee" surfaced the
  stranger-403 disclosure and the missing permission re-read after locking.

## 5. Prompting patterns to avoid

- Asking for "a secure app" without defining assets, actors or guarantees.
- Accepting UI-level controls as security controls.
- Generating a hash chain without canonical JSON serialisation (jsonb key order breaks it).
- Writing tests after the implementation without revisiting the specification — this is how the
  revocation-order mistake slipped in.
- Using presigned URLs "for performance" in a system whose core requirement is immediate
  revocation.

---

## 6. Reproducing the build

The resulting repository is self-contained:

```bash
npm install
npm --prefix client install
cp .env.example .env        # set DATABASE_URL, TEST_DATABASE_URL, ADMIN_*
npm run db:migrate
npm run db:seed
npm test
npm run build
npm start
```

The security claims are reproducible through `npm test` and `npm run audit:verify`, not through
this document. If the two disagree, the tests and the running system win.
