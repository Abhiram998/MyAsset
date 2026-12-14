# MyAsset V2.0 — Phase 11B Staging Execution & V2 Env Isolation Report

**Date:** 2026-12-14  
**Branch:** `v2-dev` (local checkpoint; **not pushed**, `main` unchanged at `76eb6e74bc61881291ef56b2a8153cfa636fdb42`)  
**Status:** **`NEON_STAGING_VERIFIED_&_V2_ENV_ISOLATION_IMPLEMENTED`** (Preview deploy pending user adding the 3 `v2-dev` Preview-only vars + push authorization).

---

## 1. Cloud Resources & Isolation Verified

- **Vercel Project:** `myasset` (`prj_KQ436FSTOwZMSV2WZuK2N8kz3C9M`, Hobby `$0`, `abhi95978-3482`, `excessBillingEnabled: false`)
  - **V1 Production (untouched):** `dpl_6aMCJ4YDLHNg9maayiZaCb7sJ7LB` (`main` @ `76eb6e74bc61881291ef56b2a8153cfa636fdb42`)
  - **Latest `v2-dev` Preview (`dbd78ce`):** `dpl_Gm18EJBvBW9C6RpK41MPnfjELvbW` (`ssoProtection: true`, unauthenticated `/api/health` blocked with `302` → `vercel.com/sso-api`)
  - **Legacy V1 Shared Vars (`target: ["production", "preview"]`, untouched & not decrypted):** `NODE_ENV`, `POSTGRES_URL`, `COOKIE_SECRET`
- **Neon Staging Project (`my asset` / `quiet-mouse-00379226`):**
  - **Plan:** Free (`$0/mo`), **Region:** AWS Singapore (`ap-southeast-1`), **Database:** `neondb`, **PostgreSQL:** `18.7`
  - **Migrations `001`–`010`:** Applied cleanly (`59` tables, `5` roles, `191` FKs, `113` indexes).
  - **Integration + Concurrency + Multi-Process Worker (`pg_advisory_xact_lock`):** `phase11b_neon_validation.test.js` **100% PASS**.
  - **Manual Worker (`node server/worker/evaluator-worker.js --once`):** **PASS** (exit `0`, both synthetic orgs `COMPLETED`, `1` notification created, `0` errors).

---

## 2. V2 Environment Isolation Architecture (`server/config/envIsolation.js`)

Because Vercel rejects duplicating `POSTGRES_URL` or `COOKIE_SECRET` on `preview + v2-dev` when `production, preview` entries already exist, MyAsset V2 now enforces fail-closed isolation via `isV2IsolatedStaging()`:

- **Engages when ANY of:** `MYASSET_V2_STAGING === 'true'`, `VERCEL_ENV === 'preview'`, or `VERCEL_GIT_COMMIT_REF === 'v2-dev'` (and invalid `MYASSET_V2_STAGING` values throw `FATAL`).
- **Required V2-only variables (scoped exclusively to `Preview` + `gitBranch: v2-dev`):**
  1. `MYASSET_V2_STAGING=true`
  2. `MYASSET_V2_POSTGRES_URL` (Neon Free pooled URL)
  3. `MYASSET_V2_COOKIE_SECRET` (new 48-byte random secret; minimum 32 chars, placeholders rejected)
- **Strict guarantees:** Legacy `POSTGRES_URL`, `DATABASE_URL`, and `COOKIE_SECRET` fallback is **forbidden** when isolated staging is active; missing V2 credentials fail closed at startup. Verified across `auth.config.js`, `postgres.js`, `database.js`, and `migrate_pg.js` (`phase11b_env_isolation.test.js`: **`10/10 PASS`**).

---

## 3. Documented Limitations & Cost Status

- **Evidence storage:** `LIVE_STORAGE_NOT_CONFIGURED` (Cloudflare R2 / S3 **NOT_AUTHORIZED**; `UnconfiguredRemoteStorageProvider` fails closed `503`).
- **Backup/restore:** `FULL_RESTORE_NOT_VERIFIED` (local `pg_dump -Fc` + `pg_restore --list` verified; full restore into a disposable recovery DB awaits approval).
- **Cloud cost:** `$0` (`Vercel Hobby` + `Neon Free`, no R2, no cron scheduler, no billing activated).
