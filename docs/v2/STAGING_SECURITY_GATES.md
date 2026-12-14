# MyAsset V2.0 — Staging Security Gates

**Every mandatory gate below must be PASS before inviting any pilot tester (synthetic data only).**

| Gate | Requirement | Current Status |
|---|---|---|
| **SG-01** | `NODE_ENV=production`, strong `COOKIE_SECRET` (32+ random bytes, no placeholder) | `READY` (code enforced) |
| **SG-02** | Strict PostgreSQL TLS (`rejectUnauthorized: true`, no `sslmode=disable` or self-signed opt-out) | `READY` (`11/11` TLS tests) |
| **SG-03** | Private R2 bucket (no public URL, bucket-scoped token, `redirect: 'error'`, SSRF checks) | `NOT_LIVE_VERIFIED` |
| **SG-04** | Scoped secret separation (never copy `.env.test.local` or local DB password to cloud) | `READY` (policy) |
| **SG-05** | Strict `ALLOWED_ORIGIN` + `APP_PUBLIC_URL` (HTTPS only, no `*`), CSRF double-submit active | `READY` |
| **SG-06** | Secure `HttpOnly` cookies behind HTTPS proxy (`trust proxy` enabled in prod) | `IMPLEMENTED_NOT_LIVE_VALIDATED` |
| **SG-07** | Two-organization isolation (assets, WOs, evidence, maintenance, transfers, reports, notifications) | `VERIFIED_AUTOMATED` (re-verify on staging) |
| **SG-08** | Safety clearance invariant (`UNSAFE` lock blocks bypass/allocation; independent clearance required) | `VERIFIED_AUTOMATED` (SQLite + PG 16) |
| **SG-09** | Multi-process worker atomic lease (`pg_advisory_xact_lock`) & zero duplicate notifications | `VERIFIED_INTEGRATION` (re-verify on staging) |
| **SG-10** | Full isolated `pg_restore` rehearsal into disposable recovery DB | **`BLOCKED` (`FULL_RESTORE_NOT_VERIFIED`)** |
| **SG-11** | Zero secrets/dumps/evidence in Git; `npm audit --omit=dev` = `0` vulnerabilities | `READY` |
| **SG-12** | Optional BLE/Email/SMS/Push clearly marked disabled/`NOT_CONFIGURED` | `READY` |


### V2 Staging Env Isolation Update (Phase 11B)
- **SG-13 (`READY` — automated `10/10`):** `server/config/envIsolation.js` enforces `MYASSET_V2_POSTGRES_URL` & `MYASSET_V2_COOKIE_SECRET` when `MYASSET_V2_STAGING=true`, `VERCEL_ENV=preview`, or `VERCEL_GIT_COMMIT_REF=v2-dev`, preventing any fallback to legacy V1 `POSTGRES_URL` / `COOKIE_SECRET`.
