# TrustVault

Private document sharing with **immediate revocation** and a **tamper-evident audit log**.

TrustVault lets a signed-in user upload a file into private storage, grant another registered
account **view-only** or **view + download** access, and revoke that access instantly. Every
security-relevant action is appended to a SHA-256 hash chain that anyone with administrator
access can verify end to end.

```
React 19 + Vite + Tailwind   ──┐
                               ├──  Express 4 (Node.js 20+)  ──  PostgreSQL 17 + Prisma 6
Private local/S3 storage     ──┘            │
                                            └──  Append-only audit hash chain
```

---

## Table of contents

1. [The five guarantees](#the-five-guarantees)
2. [Quick start](#quick-start)
3. [Environment variables](#environment-variables)
4. [Scripts](#scripts)
5. [Architecture](#architecture)
6. [API surface](#api-surface)
7. [Audit chain design](#audit-chain-design)
8. [Storage and downloads](#storage-and-downloads)
9. [Sessions and CSRF](#sessions-and-csrf)
10. [Testing](#testing)
11. [Deployment (Render)](#deployment-render)
12. [Project structure](#project-structure)
13. [Known limitations](#known-limitations)

---

## The five guarantees

| # | Guarantee | How it is enforced | Where to verify |
|---|-----------|--------------------|-----------------|
| **G1** | Every document request is authorised server-side; a document ID is never trusted | All document routes call `loadDocumentAccess()` / `loadDocumentForManagement()`. UUIDs are validated with Zod. Strangers get `404` (existence is not disclosed); recipients get `403` for management. | `src/services/document-access.js`, `tests/documents.test.js`, `tests/permissions.test.js` |
| **G2** | Permissions are re-checked on every view and download, and revocation is immediate | View/download run inside a transaction that locks the document row **and** the caller's active share row `FOR UPDATE`, reads the permission *after* locking, then streams. There are no presigned or permanent URLs. A saved URL stops working the moment a share is revoked. | `src/routes/documents.js`, `tests/documents.test.js` ("G2") |
| **G3** | Viewing never grants downloading | `VIEW` can call `/view` (metadata + a bounded, text-only preview) but `/download` requires `DOWNLOAD` and returns `403`. The view route never returns the original bytes. | `src/routes/documents.js`, `tests/documents.test.js` ("G3") |
| **G4** | Only the owner or an administrator can share, revoke or delete | `loadDocumentForManagement()` requires `canManage` (owner or `ADMIN`). Recipients are rejected with `403`; strangers with `404`. | `src/services/document-access.js`, `tests/permissions.test.js` |
| **G5** | Audit logging is exactly-once, append-only and tamper-evident | Each action commits atomically with exactly one audit row. A singleton chain-state row is locked `FOR UPDATE` to serialise appends. PostgreSQL triggers reject `UPDATE`/`DELETE` on `audit_logs`. Verification recomputes every hash and compares the chain head with the state row. | `src/services/audit.js`, `prisma/migrations/*/migration.sql`, `tests/audit.test.js` |

Additional properties:

- A **VIEW** grant can never be turned into a download by editing the client — the server checks
  the permission on the share row, not on any UI state.
- A **failed** or **forbidden** action does not leave a partial audit entry, because the audit
  insert shares the action's database transaction.
- Deleting a document soft-deletes it, revokes every active share, removes the stored object and
  writes one `DOCUMENT_DELETED` entry containing the number of revoked shares.
- Reading the global audit log and verifying the chain are themselves audited
  (`ADMIN_AUDIT_VIEWED`, `ADMIN_AUDIT_VERIFIED`), so even administrators leave a trace.

---

## Quick start

### Prerequisites

- Node.js **20.19+** (developed on Node 26)
- PostgreSQL **14+** (developed on PostgreSQL 17)
- npm 10+

### 1. Install

```bash
git clone <your-private-repo-url> trustvault
cd trustvault
npm install
npm --prefix client install
```

`npm install` runs `prisma generate` automatically (postinstall).

### 2. Configure

```bash
cp .env.example .env
```

Edit `.env` and set at minimum:

```ini
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/trustvault?schema=public
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/trustvault_test?schema=public
# Optional: only needed if you want a seeded administrator account.
# ADMIN_EMAIL=admin@trustvault.local
# ADMIN_PASSWORD=ChangeMe!2026
```

Create both databases:

```bash
createdb trustvault
createdb trustvault_test
```

Email is optional locally. Without `SMTP_HOST`, verification and password-reset link/code are
printed to the API console (`event: email.preview`) so the flows remain testable offline. Set the
`SMTP_*` and `EMAIL_FROM` variables to deliver real mail (see
[Environment variables](#environment-variables)).

### 3. Migrate and (optionally) seed

```bash
npm run db:migrate   # applies prisma/migrations
npm run db:seed      # optional: creates/promotes an administrator from ADMIN_* env vars
```

The seed is idempotent and is skipped when `ADMIN_EMAIL` / `ADMIN_PASSWORD` are unset. It never
changes an existing account's password; it only promotes an existing account to `ADMIN` (and audits
that change). Most deployments can simply register a normal account instead.

### 4. Run

Development (API on `:4000`, Vite on `:5173` with an `/api` proxy):

```bash
npm run dev
```

Open <http://localhost:5173>.

Production-style (build the SPA, then serve everything from Express):

```bash
npm run build
npm run start
```

Open <http://localhost:4000>. The SPA fallback is enabled only when `client/dist/index.html`
exists.

### 5. Sign in

Register a normal account at `/register`, verify the address with the 6-digit code emailed to you,
and sign in. An administrator account is optional; if you seeded one, use its `ADMIN_EMAIL` /
`ADMIN_PASSWORD`. Change any seeded password before deploying anywhere public.

---

## Environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `NODE_ENV` | `development` | `production` enables secure cookies and proxy trust by default. |
| `PORT` | `4000` | HTTP port. Render injects its own. |
| `DATABASE_URL` | — (required) | PostgreSQL connection string used by Prisma. |
| `TEST_DATABASE_URL` | — | Dedicated `*_test` database. Tests refuse to run against a non-test database. |
| `APP_ORIGIN` | `http://localhost:5173` | Primary browser origin used for CORS and same-origin checks. Falls back to `RENDER_EXTERNAL_URL`. |
| `ALLOWED_ORIGINS` | — | Extra comma-separated origins allowed by CORS. |
| `RENDER_EXTERNAL_URL` | — | Automatically added to allowed origins when present. |
| `COOKIE_SECURE` | `true` in production | Send the session cookie only over HTTPS. |
| `COOKIE_NAME` | `tv_session` | Session cookie name. |
| `SESSION_TTL_HOURS` | `168` | Server-side session lifetime. |
| `STORAGE_DRIVER` | `local` | `local` (private directory) or `s3` (private bucket). |
| `STORAGE_DIR` | `./storage` | Local storage root, resolved outside the web root. |
| `MAX_UPLOAD_BYTES` | `26214400` (25 MB) | Multer and validation limit. |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | — | S3-compatible private storage. Required when `STORAGE_DRIVER=s3`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | — | Optional account created/promoted by `npm run db:seed`. Leave unset to run without an admin account. Password must be ≥ 12 chars. |
| `SMTP_HOST` | — | SMTP server for verification/reset emails. When empty, link/code is logged to the console (development only). |
| `SMTP_PORT` | `587` | SMTP port. |
| `SMTP_SECURE` | `false` | Use implicit TLS (`true` for port 465). |
| `SMTP_USER`, `SMTP_PASS` | — | SMTP credentials, if the provider requires them. |
| `EMAIL_FROM` | `TrustVault <no-reply@trustvault.local>` | Sender address. Must be authorised by your mail provider. |
| `REQUIRE_EMAIL_VERIFICATION` | `false` | When `true`, sign-in is blocked until the emailed 6-digit verification code is entered. |
| `TRUST_PROXY` | `1` in production | Trust the first reverse-proxy hop (needed for correct `req.protocol`). |
| `RATE_LIMIT_DISABLED` | `false` | Disable rate limits (tests set this automatically). |

`.env` is git-ignored. `.env.example` documents every variable and contains placeholders only.

---

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | API + Vite dev server concurrently. |
| `npm run dev:server` | API only (nodemon). |
| `npm run dev:client` | Vite only. |
| `npm run build` | Build `client/dist`. |
| `npm run start` | Run the production server. |
| `npm run db:migrate` | Apply committed migrations (`prisma migrate deploy`). |
| `npm run db:migrate:dev` | Create a new migration during development. |
| `npm run db:seed` | Optionally create/promote an administrator (skipped without `ADMIN_*`). |
| `npm run db:reset` | Reset the database (development only). |
| `npm test` | Jest + Supertest against `TEST_DATABASE_URL`. |
| `npm run test:watch` | Watch mode. |
| `npm run audit:verify` | CLI audit-chain verification against `DATABASE_URL`. |

---

## Architecture

```
client/                      React SPA (Vite, Tailwind, React Router)
  src/lib/api.js             fetch wrapper with cookies + 401 handling
  src/contexts/              auth session and toast notifications
  src/pages/                 login/register, dashboard, document, admin
src/
  app.js                     Express middleware, routes, SPA fallback
  server.js                  HTTP listener + graceful shutdown
  config.js                  env parsing and validation
  db.js                      Prisma client
  routes/auth.js             register, login, logout, me, email verification, password reset
  routes/documents.js        list, upload, detail, view, download, delete, shares, audit
  routes/admin.js            stats, users, documents, global audit, chain verify
  services/auth.js           bcrypt, session tokens, hashed one-time email codes, cookies
  services/mailer.js         SMTP delivery + console preview fallback
  services/document-access.js  central authorisation + row locking
  services/audit.js          hash chain append + verification
  services/files.js          MIME allowlist, magic-byte checks, previews
  services/storage.js        private local and S3 adapters
  middleware/                security, auth, error handling
prisma/
  schema.prisma              data model
  migrations/                committed SQL, including DB-level invariants
  seed.js                    optional administrator bootstrap
scripts/verify-audit.js      independent chain verifier
tests/                       Jest + Supertest suites (G1–G5 and hardening)
```

### Data model (abridged)

- `User` — `USER` or `ADMIN`, bcrypt password hash, optional `email_verified_at`.
- `Session` — SHA-256 hash of a 256-bit random token, expiry, IP/user agent.
- `PasswordResetToken` — bcrypt hash of a single-use 6-digit code, 10-minute expiry, `used_at`, attempt counter, requester IP.
- `EmailVerificationToken` — bcrypt hash of a single-use 6-digit code, 10-minute expiry, `used_at`, attempt counter.
- `Document` — owner, original name, storage key, MIME, size, SHA-256, soft-delete fields.
- `Share` — `(document, user, permission)` with `revoked_at` history. A **partial unique index**
  guarantees at most one active share per document/recipient.
- `AuditLog` — monotonically increasing `seq`, `prev_hash`, `hash`, JSONB metadata.
- `AuditChainState` — single row (`id = 1`) holding the current `seq` and `last_hash`.

---

## API surface

All endpoints are JSON unless noted. Authentication is a cookie; there are no bearer tokens.

### Auth

| Method | Path | Notes |
|--------|------|-------|
| `POST` | `/api/auth/register` | `{name,email,password}`. Password ≥ 12 chars, letter + number. Role is always `USER`. Emails a 6-digit verification code. |
| `POST` | `/api/auth/login` | Generic error for unknown account or wrong password. Returns `403` if verification is required and pending. |
| `POST` | `/api/auth/logout` | Destroys the server-side session. |
| `GET` | `/api/auth/me` | Current user, including `emailVerifiedAt`. |
| `POST` | `/api/auth/forgot-password` | `{email}`. Always returns the same generic response; emails a single-use reset code if the account exists. |
| `POST` | `/api/auth/reset-password` | `{email,code,password}`. Consumes the code, rotates the password, marks the email verified and revokes every session. |
| `POST` | `/api/auth/verify-email` | `{email,code}`. Marks the address verified and consumes the code. |
| `POST` | `/api/auth/resend-verification` | `{email}`. Generic response; issues a new code only for unverified accounts. |

Reset emails contain a one-click link to `/reset-password` (with a prefilled 6-digit code) and verification emails contain a 6-digit code. The SPA routes are
`/verify-email` or `/reset-password?email=…`. Only a bcrypt hash of each code is stored. Codes expire
after 10 minutes, allow at most 5 attempts, and are marked used inside the same transaction that
changes the account.

### Documents

| Method | Path | Permission |
|--------|------|------------|
| `GET` | `/api/documents` | Authenticated. Returns `{owned, shared}`. |
| `POST` | `/api/documents` | Authenticated. Multipart field `file`. |
| `GET` | `/api/documents/:id` | Any active access. Management fields only for owner/admin. |
| `GET` | `/api/documents/:id/view` | `VIEW` **or** `DOWNLOAD`. Audited. Text-only preview. |
| `GET` | `/api/documents/:id/download` | `DOWNLOAD`, owner or admin. Audited. Streams attachment. |
| `GET` | `/api/documents/:id/audit` | Owner or admin. |
| `DELETE` | `/api/documents/:id` | Owner or admin. Soft-delete + revoke all. |
| `POST` | `/api/documents/:id/shares` | Owner or admin. `{email, permission}`. |
| `PATCH` | `/api/documents/:id/shares/:shareId` | Owner or admin. `{permission}`. |
| `DELETE` | `/api/documents/:id/shares/:shareId` | Owner or admin. Immediate revocation. |

### Admin (`ADMIN` role only)

| Method | Path | Notes |
|--------|------|-------|
| `GET` | `/api/admin/stats` | Counts of users, live/deleted documents, active shares, audit rows. |
| `GET` | `/api/admin/users` | Paginated accounts with counts. |
| `GET` | `/api/admin/documents` | Paginated documents, including soft-deleted. |
| `GET` | `/api/admin/audit` | Paginated global audit; filters `action`, `actorId`, `documentId`, `from`, `to`. Reading it is audited. |
| `GET` | `/api/admin/audit/verify` | Recomputes the full chain. Audited. |
| `GET` | `/api/admin/audit/:seq` | Single entry by sequence. |

Errors have a stable shape:

```json
{ "error": { "code": "FORBIDDEN", "message": "Only the owner or an administrator can manage this document" } }
```

---

## Audit chain design

For every entry:

```
payload = { v, seq, action, actorId, actorEmail, documentId,
            targetType, targetId, metadata, createdAt, prevHash }
hash    = SHA-256( stableStringify(payload) )
```

`stableStringify` sorts object keys recursively because PostgreSQL `jsonb` does not preserve key
order — without canonicalisation, verification would produce false mismatches.

Append procedure (inside the same transaction as the action):

1. Ensure the singleton `audit_chain_state` row exists.
2. `SELECT ... FOR UPDATE` that row. This serialises all writers, so concurrent requests cannot
   fork the chain.
3. `seq = state.seq + 1`, `prevHash = state.last_hash`.
4. Insert the entry, then update the chain-state row to the new head.
5. Commit. If the caller's action fails, the audit insert rolls back with it.

Verification (`verifyAuditChain`):

- walks entries in `seq` order in pages of 250;
- checks contiguous sequence numbers;
- checks `prev_hash` equals the previous entry's `hash`;
- recomputes each hash from its contents;
- compares the final head (`seq` and `hash`) with `audit_chain_state`.

Any modification, deletion, reordering or truncated tail is therefore detectable. The database
enforces append-only behaviour even for a compromised application account:

```sql
CREATE TRIGGER audit_logs_immutable
BEFORE UPDATE OR DELETE ON "audit_logs"
FOR EACH ROW EXECUTE FUNCTION trustvault_audit_immutable();
```

A keyed hash or external anchor would additionally protect against an attacker who can rewrite
both the table and the state row (see [Known limitations](#known-limitations)).

Run the verifier independently:

```bash
npm run audit:verify
```

---

## Storage and downloads

- **Local driver (default):** files live under `STORAGE_DIR` (`./storage`), which is outside
  `client/dist` and therefore outside the web root. `/storage/*` is explicitly answered with
  `404`. Objects are named `documents/<uuid>`; the original filename is never used as a path.
- **S3 driver:** objects are private (no ACL), encrypted with `AES256` (SSE-S3), and only the
  server's IAM credentials can read them. The SDK is loaded lazily, so local mode does not need
  S3 credentials.
- **Downloads never redirect.** The API reads the object, re-checks the SHA-256 against the value
  recorded at upload, writes one `DOCUMENT_DOWNLOADED` entry, then sends the bytes with
  `Content-Type: application/octet-stream`, `Content-Disposition: attachment`,
  `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store`.
- **Views never send the original.** `/view` returns metadata plus, for text-like MIME types, at
  most 4,000 characters of preview. Binary files get `preview: null`. This is deliberate: a
  view-only recipient must not be able to reconstruct the original file.

Upload validation:

- allowlist of extensions and MIME types;
- magic-byte / file-signature verification (a `.png` that is not a PNG is rejected);
- empty files rejected;
- 25 MB default limit enforced by Multer **and** by validation;
- filenames sanitised (directory traversal stripped);
- SHA-256 computed before the document row is created.

---

## Sessions and CSRF

- A login creates a **256-bit random token** sent as an `HttpOnly`, `SameSite=Strict`,
  `Path=/` cookie (`Secure` in production).
- Only `SHA-256(token)` is stored in PostgreSQL. A database leak does not expose usable sessions.
- Logout deletes the session row; replaying the old cookie returns `401`.
- Expired sessions are rejected and deleted.
- CSRF defence in depth: `SameSite=Strict` plus an origin check on every state-changing request.
  Cross-site `Sec-Fetch-Site` requests are rejected.
- Login responses and errors are deliberately uniform, and a dummy bcrypt comparison equalises
  timing for unknown accounts.
- Email verification and password reset use a single-use 6-digit code. Only a bcrypt hash of the
  code is stored; each code expires after 10 minutes, allows at most 5 attempts, and older codes are
  invalidated when a new one is issued. A successful reset revokes all sessions and marks the email
  verified.
- Forgot-password and resend-verification always return the same message whether or not an account
  exists, and mail delivery is not awaited by the HTTP response so timing does not leak existence.
- When `REQUIRE_EMAIL_VERIFICATION=true`, registration issues no session and login returns `403`
  until the emailed code is entered.
- Rate limits: 600 requests / 15 min per IP globally, 20 / 15 min for login, registration and the
  password-reset/verification endpoints.
- Helmet sets CSP, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`, and the server hides
  `X-Powered-By`.

---

## Testing

```bash
npm test
```

The suite uses a dedicated `TEST_DATABASE_URL` (the name must contain `test`; otherwise the run
aborts). `tests/global-setup.js` applies migrations with `prisma migrate deploy`; `tests/setup-db.js`
truncates and re-seeds the chain state before every test, so each test is independent.

Coverage highlights:

- **Auth:** password hashing, cookie flags, hashed session tokens, duplicate email, weak
  passwords, uniform login errors, logout/replay, expiry, CSRF origin rejection.
- **Email auth:** hashed single-use verification and reset codes, expiry, replay rejection,
  attempt-cap lockout, generic responses that do not disclose accounts, session revocation after
  reset, password rotation, and the optional verified-email login gate.
- **G1:** anonymous rejection, non-enumerable IDs, strangers get 404, list scoping.
- **G2:** revocation is immediate for the exact saved URL; re-sharing works; permission upgrade
  applies immediately.
- **G3:** VIEW can view but never download; view is audited as `DOCUMENT_VIEWED`, not as a
  download; no attachment is returned.
- **G4:** recipients cannot share/revoke/delete; owner and admin can; admin endpoints require
  `ADMIN`.
- **G5:** exactly-once action logging, failed actions leave no entries, hash links, DB-level
  append-only trigger, detectable privileged tampering, detectable tail deletion, concurrent
  appends, audit pagination/filtering.
- **Hardening:** security headers, role-escalation attempt, MIME spoofing, oversized/empty files,
  filename traversal, malformed JSON, non-UUID IDs, download headers.

Current status: **46 tests across 6 suites, all passing.**

---

## Deployment (Render)

`render.yaml` declares a web service and a PostgreSQL database.

1. Push the repository to a **private** GitHub repo.
2. In Render: **New → Blueprint**, select the repo.
3. Set the `sync: false` secrets in the dashboard:
   - S3 credentials if you use `STORAGE_DRIVER=s3` — any S3-compatible provider works.
     **Backblaze B2** has a free 10 GB tier with no credit card: bucket name, region
     (`us-west-004` and similar), endpoint (`https://s3.us-west-004.backblazeb2.com`), and an
     application key ID/secret. Cloudflare R2 and Supabase Storage also work, but R2 requires a
     payment method and Supabase needs `S3_FORCE_PATH_STYLE=true`;
   - configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `EMAIL_FROM`
     in the dashboard for real password-reset/verification codes (without them, codes are only
     written to logs);
   - `REQUIRE_EMAIL_VERIFICATION=true` if you want to block sign-in until the address is confirmed;
   - optionally `ADMIN_EMAIL` / `ADMIN_PASSWORD` (≥ 12 chars) to seed an administrator. Leave them
     unset if you only need normal user accounts.
4. Deploy. The start command applies migrations, optionally seeds the administrator (idempotent) and
   starts Express.

Important production notes:

- **Use S3 for storage on Render.** A web service's local filesystem is ephemeral; uploaded files
  would disappear on redeploy. `render.yaml` defaults `STORAGE_DRIVER` to `s3`.
- `COOKIE_SECURE=true` and `TRUST_PROXY=1` are set in `render.yaml`. The app also adds
  `RENDER_EXTERNAL_URL` to its allowed origins automatically.
- Health check: `GET /api/health` (returns `503` if the database is unreachable).
- Run `npm run audit:verify` as a one-off Render job to verify the production chain.
- Render terminates TLS; the app trusts the first proxy hop so `req.protocol` and secure cookies
  behave correctly.

### Alternative: Docker Compose

A minimal local production-like stack:

```yaml
services:
  db:
    image: postgres:17
    environment:
      POSTGRES_PASSWORD: postgres
      POSTGRES_DB: trustvault
    ports: ['5432:5432']
    volumes: ['pgdata:/var/lib/postgresql/data']
  app:
    build: .
    environment:
      DATABASE_URL: postgresql://postgres:postgres@db:5432/trustvault?schema=public
      NODE_ENV: production
      COOKIE_SECURE: 'false'   # only for local HTTP testing
      STORAGE_DRIVER: local
      STORAGE_DIR: /data/storage
      # Optional administrator seed:
      # ADMIN_EMAIL: admin@trustvault.local
      # ADMIN_PASSWORD: ChangeMe!2026
    ports: ['4000:4000']
    volumes: ['files:/data/storage']
    depends_on: ['db']
volumes:
  pgdata:
  files:
```

---

## Project structure

```
.
├── client/                     React SPA
│   ├── src/components/         layout, cards, modal, UI primitives, upload
│   ├── src/contexts/           auth + toast providers
│   ├── src/lib/                fetch wrapper, formatting, action metadata
│   ├── src/pages/              auth, dashboard, shared, document, admin, 404
│   └── vite.config.js          `/api` proxy to :4000
├── prisma/
│   ├── migrations/             committed SQL + hardening invariants
│   ├── schema.prisma
│   └── seed.js
├── scripts/verify-audit.js     standalone chain verifier
├── src/
│   ├── middleware/             security, errors
│   ├── routes/                 auth, documents, admin
│   ├── services/               auth, access control, audit, files, storage
│   ├── app.js
│   └── server.js
├── tests/                      Jest + Supertest
├── .env.example
├── THREATS.md                  threat model and abuse cases
├── PROMPTS.md                  AI-assisted development log
├── render.yaml
└── README.md
```

---

## Known limitations

These are deliberate scope choices for the challenge, documented in `THREATS.md`:

- The hash chain is **unkeyed**. An attacker with write access to both `audit_logs` and
  `audit_chain_state` could rewrite history consistently. Mitigations: DB trigger, restricted
  database role, off-box backups, periodic external anchoring / signing of the head hash.
- **Local storage** is single-node. Multi-instance deployments must use the S3 driver.
- **No MFA.** Email verification and 6-digit password-reset codes are implemented, but possession of
  the password (or a compromised mailbox) is still sufficient for access.
- **Email delivery depends on SMTP.** In production a missing `SMTP_HOST` means codes cannot be
  delivered; development prints them to the console instead.
- **No antivirus scanning.** Type and magic-byte validation reduce risk but do not make uploaded
  content trusted.
- **No per-user quotas.** Rate limits are per IP; a determined authenticated user could still
  consume storage.
- Administrators can read any document and the full audit log by design; their actions are
  audited, but the role is intentionally powerful.
- Verification is O(n) in the number of audit rows. For very large logs, run it as a background
  job and anchor the head externally.

---

Built for the TrustVault secure document sharing challenge. See `THREATS.md` for the threat model
and `PROMPTS.md` for the AI-assisted development record.
