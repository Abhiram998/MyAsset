# MyAsset V2.0 — Phase 10C Production Readiness Report

**Date:** 2026-12-12  
**Branch:** `v2-dev` (baseline `8ad439772acc22addd9508304062eecd42487c14`, `main` unchanged at `76eb6e74bc61881291ef56b2a8153cfa636fdb42`)  
**Decision:** **`READY_WITH_DOCUMENTED_LIMITATIONS`** for controlled core deployment once managed PostgreSQL & private evidence storage are provisioned; **NO deployment performed in Phase 10C**.

---

## 1. Release Gate Classification

| Component | Classification | Essential for Core? | Evidence / Gap |
|---|---|---|---|
| Vanilla HTML/CSS/JS + Node 24 Express 5 + `vercel.json` / `api/index.js` | `READY` | Yes | Entry points verified; `require.main === module` guard; static routes mapped |
| Auth, sessions, CSRF, CORS, CSP, 5-role AuthZ & multi-org isolation | `READY` | Yes | Verified across Phases 1–10B (SQLite + PostgreSQL 16.16) |
| Production env validation (`COOKIE_SECRET`, `DATABASE_URL`, strict TLS) | `READY` | Yes | Fail-closed in `production`; `buildPgSslConfig` rejects remote TLS bypass (`11/11`) |
| PostgreSQL 16 schema & migrations `001`–`010` | `READY` | Yes | Verified live on local PG 16.16 (`59` tables, `5` roles, both PG suites pass) |
| Managed production PostgreSQL instance | `NOT_CONFIGURED` | Yes | Requires owner provisioning (Neon / Supabase / RDS / Render PG) |
| Private evidence object storage abstraction | `READY` (contract) | Yes (if evidence enabled) | `UnconfiguredRemoteStorageProvider` fails closed (`503 LIVE_STORAGE_NOT_CONFIGURED`) in prod |
| Live cloud evidence bucket (Vercel Blob / S3 / R2) | `NOT_CONFIGURED` | Yes (if evidence enabled) | Local disk is ephemeral on serverless; requires approved cloud adapter |
| Liveness/readiness checks & `X-Request-Id` | `READY` | Yes | `/api/health` (`200`), `/api/ready` (`200`/`503` sanitized), `phase10c_readiness.test.js` |
| Backup archive & TOC verification (`pg_dump -Fc`) | `FULL_RESTORE_NOT_VERIFIED` | Yes | `pg_dump` exit `0`, `278,723` bytes, `59` tables verified via `pg_restore --list`; full restore to a disposable DB requires `CREATEDB` |
| Vercel runtime live execution (`vercel.json`, `api/index.js`) | `IMPLEMENTED_NOT_LIVE_VALIDATED` | Yes (if Vercel chosen) | `api/index.js` exports Express `app` cleanly; `VERCEL=1` rejects `STORAGE_PROVIDER=local` |
| Background worker (`server/worker/evaluator-worker.js`) | `READY` (code) | Recommended | Multi-process atomic lease (`BEGIN IMMEDIATE` / `pg_advisory_xact_lock`) verified |
| Production background worker scheduler | `NOT_CONFIGURED` | Recommended | Needs external cron/worker host (do not run continuous loop inside Vercel request) |
| External Email/SMS/Push delivery | `NOT_CONFIGURED` | Optional | Truthfully reports `NOT_CONFIGURED` |
| Scheduled report definitions & CSV exports | `READY_WITH_DOCUMENTED_LIMITATIONS` | Optional | Definitions & formula-safe CSV exports work; email delivery `NOT_CONFIGURED` |
| Physical BLE tags & `MyAsset Connect` supervision | `NOT_TESTED` | Optional | Simulated Python ↔ Node E2E verified; physical RF range/tag tests unexecuted |

---

## 2. Hosting & Storage Options Comparison (Summary — No Accounts Created)

| Layer | Option A (Low-Friction) | Option B (Portable / Low-Cost) | Key Trade-offs |
|---|---|---|---|
| **Web + API** | Vercel (Hobby/Pro) via `api/index.js` | Render / Railway / Fly.io Node 24 container | Vercel free tier has function duration limits & no persistent disk; container hosts allow co-located worker |
| **PostgreSQL** | Neon / Supabase managed PG 16 | Managed PG on Render / Railway / DigitalOcean | Check free-tier sleep/pause, connection limits (pooler recommended for serverless), and automated backups |
| **Private Evidence Storage** | Vercel Blob (private access mode) | Cloudflare R2 / AWS S3 (private bucket) | Verify private-by-default URLs & auth; zero public buckets; S3/R2 avoids vendor lock-in |
| **Background Worker** | GitHub Actions / Render Cron / Railway Cron | Dedicated small container (`--once` loop) | Never run continuous loops inside serverless request handlers |
| **Monitoring / Logs** | Host built-in logs + `/api/health` & `/api/ready` uptime probe | Better Stack / Grafana Cloud free tier | Pair with `X-Request-Id` correlation headers |

*Note:* Free-tier availability, quotas, sleep policies, and payment-method requirements change over time and are **not guaranteed** — verify current provider pricing pages before provisioning in Phase 11.

---

## 3. Automated Validation Summary (Phase 10C)

- **New suite:** `tests/phase10c_readiness.test.js` — **PASS** (`/api/health`, `/api/ready`, `X-Request-Id` sanitization, malformed JSON `400`, `LocalEvidenceStorageProvider` cross-org & traversal blocks, `UnconfiguredRemoteStorageProvider` `503 LIVE_STORAGE_NOT_CONFIGURED`, prod TLS check).
- **Backup rehearsal:** `pg_dump -Fc` of `myasset_v2_test` → exit `0`, `278,723` bytes, `660` TOC lines, `59` `TABLE public` entries verified via `pg_restore --list`. Temp file deleted immediately.
- **Full regressions:** See latest run output in `docs/v2/TESTING_PLAN.md` and Phase 10C completion report.

---

## 4. Remaining Essential Production Blockers (Before Go-Live)

1. Provision managed production PostgreSQL 16 (with TLS + automated backups + connection pooling).
2. Provision and wire private cloud object storage adapter (`Vercel Blob` / `S3` / `R2`) if work-evidence uploads are enabled in production.
3. Deploy external scheduled invocation of `node server/worker/evaluator-worker.js --once` (recommended cadence: every 5 minutes).
4. Set production `COOKIE_SECRET`, `APP_PUBLIC_URL`, and `ALLOWED_ORIGIN` in the host's secret manager.

*(Physical BLE tags, gateway process supervision, and external Email/SMS/Push delivery remain optional integrations.)*
