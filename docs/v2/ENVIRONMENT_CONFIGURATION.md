# MyAsset V2.0 — Environment Configuration Specification

Use `.env.example` as the sanitized placeholder template. **Never commit `.env`, `.env.test.local`, or real secrets.**

| Variable | Required in Prod | Default / Example | Notes |
|---|---|---|---|
| `NODE_ENV` | Yes | `production` | Enables fail-closed checks, HTTPS redirect, strict TLS |
| `PORT` | Local/container | `3000` | Assigned automatically by Vercel/PaaS |
| `COOKIE_SECRET` | **Yes** | 32+ random bytes | No fallback in prod; rotate via secret manager (invalidates sessions) |
| `APP_PUBLIC_URL` | **Yes** | `https://myasset.example.com` | Canonical public URL |
| `ALLOWED_ORIGIN` | **Yes** | `https://myasset.example.com` | Strict CORS allowlist (never `*`) |
| `DATABASE_URL` / `POSTGRES_URL` | **Yes** | `postgres://...?sslmode=require` | Remote prod **always** enforces `rejectUnauthorized: true` |
| `PG_POOL_MAX` | No | `10` | Tune for serverless connection limits / pooler |
| `EVIDENCE_STORAGE_PROVIDER` | **Yes** (if evidence used) | `local` (dev only) | Prod fails closed (`503 LIVE_STORAGE_NOT_CONFIGURED`) if unset |
| `WORKER_LEASE_MS` | No | `300000` | Lease duration for `worker_job_runs` |
| `WORKER_MAX_ATTEMPTS` | No | `3` | Retry cap after crashed/expired leases |
| `NOTIFICATION_*_PROVIDER` | No | `none` | External Email/SMS/Push remain `NOT_CONFIGURED` |
| `BLE_GATEWAY_ENABLED` | No | `true` | Optional; orgs without BLE continue normally |
| `LOG_LEVEL` | No | `info` | Structured logging; never log secrets or tokens |

### Development-Only Options Blocked in Production
- `PG_SSL_REJECT_UNAUTHORIZED=false` is **ignored** when `NODE_ENV=production`.
- `sslmode=disable` on remote hosts is **ignored** when `NODE_ENV=production`.
- Missing `COOKIE_SECRET` or `DATABASE_URL`/`POSTGRES_URL` fails fast at startup.


### V2 Preview Isolation Variables (Shared V1/V2 Vercel Project)
When deploying V2 Preview alongside legacy V1 Production on the same Vercel project, set these **exclusively for `Preview` + `gitBranch: v2-dev`** (never modify V1 `production, preview` vars):
- `MYASSET_V2_STAGING=true` — forces fail-closed V2 credential isolation (also auto-triggered by `VERCEL_ENV=preview` or `VERCEL_GIT_COMMIT_REF=v2-dev`).
- `MYASSET_V2_POSTGRES_URL` — dedicated Neon staging pooled URL (legacy `POSTGRES_URL`/`DATABASE_URL` fallback is forbidden).
- `MYASSET_V2_COOKIE_SECRET` — dedicated 32+ char high-entropy random secret (legacy `COOKIE_SECRET` fallback is forbidden).
