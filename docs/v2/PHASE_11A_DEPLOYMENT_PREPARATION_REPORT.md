# MyAsset V2.0 — Phase 11A Deployment Preparation Report

**Date:** 2026-12-12  
**Branch:** `v2-dev` (baseline `2c3e30bc8267173db0e2579e2a573d95e9802e2b`, `main` unchanged at `76eb6e74bc61881291ef56b2a8153cfa636fdb42`)  
**Decision:** **`READY_FOR_APPROVED_PILOT_PROVISIONING`** (no cloud resources created, no deployment performed, no push performed).

---

## 1. Key Deliverables Completed in Phase 11A

- **Zero-dependency S3/R2 private object storage adapter** (`S3CompatibleStorageProvider` in `server/services/storage.service.js`):
  - AWS Signature V4 signing via Node 24 built-in `crypto` + `fetch`.
  - Compatible with Cloudflare R2, AWS S3, MinIO (`STORAGE_PROVIDER=r2|s3|s3_compatible`).
  - Strict SSRF endpoint validation (`validateS3Endpoint`: `https://` mandatory in production; blocks `169.254.169.254`, private RFC1918 ranges, `.internal`, and loopback in prod).
  - Enforces opaque `org_<id>/<uuid>.<ext>` keys, rejects path traversal before any remote call, never returns public URLs, never logs credentials, fails closed (`503 LIVE_STORAGE_NOT_CONFIGURED`) when creds are incomplete, and blocks `STORAGE_PROVIDER=local` on Vercel.
  - Status: **`NOT_LIVE_VERIFIED`** until tested against a real private R2/S3 bucket.
- **New contract test suite:** `tests/phase11a_storage_and_pilot.test.js` — **PASS**.
- **Provider & cost analysis:** `docs/v2/PROVIDER_SELECTION_AND_COSTS.md`.
- **R2/S3 private bucket setup guide:** `docs/v2/PRIVATE_EVIDENCE_STORAGE_SETUP.md`.
- **Private pilot test plan:** `docs/v2/PRIVATE_PILOT_TEST_PLAN.md`.

---

## 2. Vercel Payload Finding (Important)

- Vercel **Hobby** enforces a **4.5 MB** serverless function request/response body limit (Pro+ supports 20 MiB beta with 4 GB memory).
- Because MyAsset's current evidence upload endpoint sends base64 JSON, a raw 5 MB file expands to ~6.7 MB and would hit `413 FUNCTION_PAYLOAD_TOO_LARGE` on Vercel Hobby.
- **Finding:** `server/server.js` enforces a global `express.json({ limit: '1mb' })` parser, which safely caps current base64 evidence uploads at **~750 KB raw** (well below Vercel Hobby's 4.5 MB limit). Raising the limit selectively on the evidence upload route (up to **3 MB raw** on Vercel Hobby) or adopting presigned direct-to-R2 uploads should be decided in Phase 11B.
- **Hardening added in final review:** `validateS3Endpoint` now rejects embedded userinfo, query/fragment strings, `0.0.0.0`, CGNAT `100.64.0.0/10`, IPv6 ULA (`fc00::/7`), link-local (`fe80::/10`), and IPv4-mapped IPv6 (`::ffff:*`). All `S3CompatibleStorageProvider` requests set `redirect: 'error'` and `AbortSignal.timeout(15000)`.

---

## 3. Release Gates & Pending Owner Decisions

| Gate | Status | Owner Decision Needed |
|---|---|---|
| Core code, AuthZ, CSRF, CORS, CSP, dual-DB | `READY` | None |
| S3/R2 adapter code & mock contract tests | `READY` (`NOT_LIVE_VERIFIED`) | Approve creating private R2/S3 bucket |
| Managed PostgreSQL 16 (Neon / Supabase / Render) | `NOT_CONFIGURED` | Approve provider & region |
| Full `pg_restore` into disposable recovery DB | `FULL_RESTORE_NOT_VERIFIED` | Approve creating temporary recovery DB in Phase 11B |
| External worker scheduler (`evaluator-worker.js --once`) | `NOT_DEPLOYED` | Approve Render Cron / Railway Cron / GH Actions |
| Web/API host (Vercel vs Node 24 container) | `NOT_DEPLOYED` | Confirm preferred host & custom domain |
| Physical BLE tags & Email/SMS/Push | `OPTIONAL` | Confirm post-launch vs pilot scope |
