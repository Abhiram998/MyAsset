# MyAsset V2.0 — Phase 11B Staging Preflight Report

**Date:** 2026-12-12  
**Branch:** `v2-dev` (baseline `dbd78cef24997181c75931d644a2e4418e10d3e9`, `main` unchanged at `76eb6e74bc61881291ef56b2a8153cfa636fdb42`)  
**Status:** **PREFLIGHT COMPLETE — NO CLOUD RESOURCES CREATED, NO DEPLOYMENT PERFORMED**

---

## 1. Recommended First-Pilot Hosting Option

Compare the three options:

| Option | Commercial Eligible? | Est. Pilot Cost | Upload Limit | Worker Support | Recommendation |
|---|---|---|---|---|---|
| **A. Vercel Hobby** + Neon Free + R2 Free + external cron | **No** (non-commercial only) | **$0/mo** | 4.5 MB body (~3 MB raw base64); current Express `1mb` JSON caps at **~700 KB raw** | External cron required | Suitable **only** for private non-commercial dev/demo staging |
| **B. Vercel Pro** + Neon Free/Launch + R2 Free + external cron | Yes | **~$20/mo+** | 4.5 MB default (20 MiB beta w/ 4 GB mem) | External cron required | Best **only** if you specifically want Vercel Pro |
| **C. Persistent Node 24 container** (Render/Railway/Fly) + Neon Free + R2 Free | Yes | **~$0–$15/mo** | Controlled solely by Express (no 4.5 MB serverless cap) | Can run API + scheduled `--once` job cleanly | **Recommended** for lowest-cost commercial-eligible pilot |

---

## 2. Exact Upload-Size Decision (Base64 + JSON Overhead)

- Express global parser (`server/server.js:55`): `express.json({ limit: '1mb' })` = `1,048,576` bytes.
- Base64 expands raw bytes by `4 / 3` (~1.333×), plus ~1–2 KB JSON metadata overhead.
- **Effective safe raw upload limit today:** **`750 KB` raw** (`750 * 1024 * 4 / 3 ≈ 1,024,000` bytes).
- **Proposed first-pilot policy:**
  - **Option 1 (zero code change, recommended for initial staging):** Keep global `1mb` JSON limit and enforce/display **`700 KB` max raw** on client & server.
  - **Option 2 (when larger photos are needed):** Add a scoped `express.json({ limit: '4.2mb' })` middleware **only** on `POST /api/v1/tasks/:id/evidence/upload` (supports **3 MB raw**, fits inside Vercel Hobby 4.5 MB cap).
  - **Option 3 (growth):** Presigned direct-to-R2 uploads (decouples binary bytes from API server completely).

---

## 3. Staging Deployment Order (15 Steps — Do Not Execute Until Approved)

1. Owner approves hosting option, plans, and any card/billing requirements (`STAGING_COST_APPROVAL.md`).
2. Create isolated **staging** Neon PostgreSQL 16 project (do not reuse local `myasset_v2_test`).
3. Create private **staging** Cloudflare R2 bucket (public access OFF, scoped API token).
4. Generate high-entropy `COOKIE_SECRET` (32+ bytes) directly in host secret manager (never chat/Git).
5. Run controlled migration `001`–`010` using migration credentials; confirm `59` tables & `5` roles.
6. Verify `S3CompatibleStorageProvider` against the real private R2 bucket (PUT/GET byte match, 404, cross-org 403, revoked key).
7. Deploy Web + API to staging host with `NODE_ENV=production`, strict `ALLOWED_ORIGIN`, and `APP_PUBLIC_URL`.
8. Verify `GET /api/health` (`200`) and `GET /api/ready` (`200`, `db: connected`, `evidence_storage: R2`).
9. Configure independent scheduler for `node server/worker/evaluator-worker.js --once` every 5 minutes.
10. Register synthetic Org A + Canary Org B and all 5 roles (`PRIVATE_PILOT_TEST_PLAN.md`).
11. Run five-role smoke tests (desktop + mobile `390x844`).
12. Run cross-org denial & safety-clearance bypass checks.
13. Upload/download synthetic evidence via authorized MyAsset endpoints (verify no public URL).
14. Execute **full isolated `pg_restore`** into a disposable recovery DB (closes **`FULL_RESTORE_NOT_VERIFIED`**).
15. Review logs, cost meters, and produce owner go/no-go decision report.

---

## 4. Current Blockers Pending Owner Approval

- **`FULL_RESTORE_NOT_VERIFIED`:** Requires approval to create a separate disposable recovery DB locally or in staging.
- **`S3CompatibleStorageProvider` (`NOT_LIVE_VERIFIED`):** Requires approval to create a private staging R2 bucket.
- **Managed PG, Web/API host & worker scheduler:** Pending provider/plan approval in `STAGING_COST_APPROVAL.md`.
- **Optional (post-pilot):** Physical BLE tags, `MyAsset Connect` supervision, Email/SMS/Push delivery.
