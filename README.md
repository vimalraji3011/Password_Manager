# Office Password Management

An internal credential vault for organization passwords. Next.js 15 (App Router),
TypeScript, Tailwind CSS, shadcn/ui-style components, Framer Motion.

Data is stored in PostgreSQL. See [Database](#database).

---

## Quick start

```bash
npm install
npm run genkey          # prints JWT_SECRET and MASTER_ENCRYPTION_KEY
cp .env.example .env.local
#   → paste the two secrets, and set DATABASE_URL
npm run db:migrate      # existing install: import data/*.json
npm run seed            # new install instead: two accounts + demo vault
npm run dev             # http://localhost:3000
```

Default accounts created by the seed (change both after first sign-in):

| Role         | Email                | Password       |
| ------------ | -------------------- | -------------- |
| System Admin | `admin@company.com`  | `Admin@12345`  |
| Viewer       | `viewer@company.com` | `Viewer@12345` |

`npm run seed` refuses to touch a database that already has accounts. Pass
`-- --force` to recreate it, or `-- --no-demo` for accounts only.

---

## The two kinds of password

This is the single most important design decision in the codebase.

| | Login passwords | Stored credentials |
| --- | --- | --- |
| Where | `users` table | `sources` table |
| Algorithm | **PBKDF2-SHA256** in the browser, then **bcrypt** cost 12 on the server | **AES-256-GCM** |
| Reversible | No — one way, by design | **Yes** — that is the point |
| Key | none (salted hash) | `MASTER_ENCRYPTION_KEY` |

The login password never leaves the browser. It is stretched with
PBKDF2-SHA256 (600 000 iterations, salted with the account's email) and only
the resulting *proof* is sent, which the server then bcrypts before storing —
see `lib/password-kdf.ts`.

This does not defeat replay; an intercepted proof is as usable as an
intercepted password, and TLS is what prevents both. What it buys is that a
password the user has probably reused elsewhere never reaches this server, its
access logs, or a crash dump.

Two consequences worth knowing:

- **HTTPS is mandatory.** `crypto.subtle` exists only in a secure context, so
  on a plain-HTTP origin the login form refuses to submit rather than quietly
  falling back to sending the password.
- **Password strength is enforced in the browser.** The server receives 44
  characters of base64 and cannot judge it. A modified client could skip the
  policy — accepted here, since anyone able to do that already holds vault
  credentials.

Accounts created before this shipped are upgraded transparently: `POST
/api/auth/prelogin` tells the browser that account still expects a password,
and the login route derives the proof and re-stores it during that final
sign-in.

Vault credentials must be readable again by an authorised user, so they are
*encrypted*, never hashed. AES-**GCM** specifically, because it is authenticated:
tampering with a stored value makes decryption fail loudly instead of
returning garbage.

> **Back up `MASTER_ENCRYPTION_KEY`.** Lose it and every stored credential is
> permanently unreadable. Rotating `JWT_SECRET` only signs everyone out.

---

## Roles and source access

| Capability | System Admin | Viewer |
| --- | :---: | :---: |
| View sources | all | assigned only |
| Search the vault | all | assigned only |
| Reveal a password | all | assigned only |
| Create / edit / delete organizations and sources | ✅ | ❌ |
| Manage users and source access | ✅ | ❌ |
| Reset another user's password | ✅ | ❌ |
| View the audit log | ✅ | ❌ |
| Edit own profile / password | ✅ | ✅ |

Access is a many-to-many mapping (`user_source_access`), editable from a user
(**User management**) or from a source (the credential dialog). A Viewer sees an
organization only if it contains a source assigned to them. Unassigned records
answer 404. Filtering happens in `lib/repository.ts`, which requires the
requesting user for every read.

| API | Who |
| --- | --- |
| `GET/POST /api/users`, `GET/PATCH /api/users/[id]` | admin (deactivate with `isActive`; there is no delete) |
| `GET/PUT /api/users/[id]/sources`, `GET/PUT /api/sources/[id]/users` | admin |
| `GET /api/me/sources` | any signed-in user |

## Sessions

A session is a signed HTTP-only cookie plus a row in `user_sessions`; both must
be valid. It ends on sign-out, after 30 minutes idle, after 8 hours, on
deactivation, role change or password reset, and when the last page is closed or
navigates away (after `SESSION_LEAVE_GRACE_SECONDS`, so that refresh works).
Reopening the app within that grace period resumes the session.

## The reveal flow

Clicking the eye icon does **not** simply decrypt:

1. The caller must have access to that source (otherwise 404).
2. Rate limited to 10 attempts per user per 5 minutes.
3. The user retypes **their own login password** — a stolen session cookie
   alone is not enough to read secrets.
4. The credential is decrypted, returned once with `Cache-Control: no-store`,
   and displayed for **10 seconds**.
5. The reveal is written to the audit log and admins are emailed.

---

## The two reset flows

**Reset user password** (`/reset-user-password`, admin) — the admin does *not*
choose the new password. They trigger the same emailed 6-digit code the user
would get from *Forgot password*, and the user sets their own. An admin who could
set another user's password could impersonate them, and the audit log would show
the user's actions rather than the admin's.

**Reset view password** (`/reset-view-password`) — the password confirmed before
a reveal *is* the user's login password, so a self-service reset would let anyone
holding a hijacked session mint themselves a new one. Instead:

```
user requests → admin approves out of band → single-use link emailed to the user
              → user sets a new password → link invalidated
```

The admin never sees the link. Only its SHA-256 hash is stored, and it expires
after 30 minutes.

---

## Email (Brevo SMTP)

Set `SMTP_*` and `FROM_EMAIL` in `.env.local`. While `EMAIL_DEV_MODE=true` — or
whenever SMTP is unconfigured — messages are printed to the server console
instead of sent, so the whole app is usable before Brevo is provisioned.

Notifications are sent for: source created / updated / deleted, organization
deleted, password revealed, reset requested / approved / rejected, and both reset
code emails.

Two rules hold throughout `lib/mailer.ts`:

- **No credential ever appears in an email.** Templates take a source name and an
  actor, never a password. OTPs are the one exception, and they are single-use,
  short-lived and hashed at rest.
- **Email failure never fails the user's action.** `sendMail` resolves with
  `{ sent: false }` rather than throwing, so a credential update still succeeds
  when SMTP is down.

---

## Database

PostgreSQL, with the schema in `lib/db-schema.ts` (applied automatically):
`users`, `organizations`, `sources`, `user_source_access`, `user_sessions`,
`audit_log`, `reset_requests`, `rate_limits`.

`npm run db:migrate` imports an older JSON datastore once, keeping ids, password
hashes and encrypted values (keep the same `MASTER_ENCRYPTION_KEY`). It does not
import from the earlier single-table `opm_documents` Postgres mode. The files
under `data/` are left in place; delete them once you have checked the import,
since they still hold hashes and encrypted credentials.

---

## Security summary

| Concern | Implementation |
| --- | --- |
| Login passwords | PBKDF2-SHA256 (600k, browser) then bcrypt cost 12 (server) |
| Stored credentials | AES-256-GCM, authenticated |
| Sessions | JWT (HS256, `jose`) in an HTTP-only, SameSite=Strict cookie; 30 min idle, 8 h absolute, revocable server-side |
| CSRF | `x-requested-with` header + Origin/Host check on every mutation |
| Rate limiting | Login (5 / 5 min), OTP request (3 / 10 min), OTP verify (6 / 10 min), reveal (10 / 5 min), prelogin (20 / 5 min) |
| Account enumeration | Login and forgot-password give identical responses for unknown addresses |
| Input validation | Zod schemas shared by the API and the forms |
| OTP / token storage | SHA-256 hashed, single-use, constant-time comparison |
| Headers | Nonce-based CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` |
| Datastore | PostgreSQL with foreign keys, unique indexes and parameterised queries |
| Indexing | `robots: noindex, nofollow` — an internal vault should never be indexed |

`jose` rather than `jsonwebtoken` because `middleware.ts` runs in the Edge
runtime, where Node's `crypto` is unavailable.

---

## Project structure

`app/` pages and API routes (`(app)/` is the signed-in shell), `components/` UI,
`lib/` server logic (`db`, `repository`, `access`, `auth`), `scripts/` seed and
migration, `middleware.ts` the first gate in front of pages.

---

## UI notes

- **Light and dark mode.** Every colour resolves through HSL custom properties in
  `globals.css`, so the two themes differ by that one block. No component
  hard-codes a colour.
- **Responsive.** `body` has `overflow-x: hidden` and the main column has
  `min-w-0`, so the page never scrolls sideways. Wide tables scroll inside their
  own container; below `md` the credential table becomes stacked cards, because
  a horizontally scrolling table would put the reveal and copy buttons out of
  reach on a phone.
- **Sidebar.** A permanent, collapsible rail from `lg` up; an off-canvas drawer
  below it, which closes on navigation and on `Escape`. The active-item highlight
  is a shared `layoutId` pill, so it slides rather than blinks.
- **Animation.** Framer Motion for page transitions, card entrances and the
  wizard steps; CSS for the ambient blobs and the button ripple, so they cost
  nothing per frame. Everything stops under `prefers-reduced-motion: reduce`.
- **Search.** `Ctrl`/`Cmd` + `K` opens a keyboard-driven palette over
  organizations, sources, usernames and URLs. In-flight requests are aborted when
  a newer one starts, so results can never arrive out of order.

---

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Production build (also type-checks and lints) |
| `npm start` | Serve the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run seed` | Bootstrap the database |
| `npm run db:migrate` | Import `data/*.json` into the database |
| `npm run genkey` | Generate `JWT_SECRET` and `MASTER_ENCRYPTION_KEY` |

---

## Deploying

Set `DATABASE_URL`, `JWT_SECRET`, `MASTER_ENCRYPTION_KEY`, `APP_URL` and the
`SMTP_*` / `FROM_*` variables, then run `npm run db:migrate` or `npm run seed`
once against that database. On serverless hosts use a pooled connection string
and consider `DATABASE_POOL_MAX=1`.

- **HTTPS is required.** Cookies are `secure` in production and password
  derivation needs `crypto.subtle`.
- Set `TRUST_PROXY=true` behind a reverse proxy, or per-IP limits stand down.
- Do not set the `SEED_*` variables on the host.

