# MyAsset V2.0 — Production Deployment Playbook

> **Non-destructive guide only.** Do not execute production deployment steps without explicit project-owner approval.

1. **Provision environment:** Managed PostgreSQL 16 (TLS enabled, automated backups), private object storage bucket (no public read), web/API host (Node 24.x), and optional standalone worker scheduler.
2. **DNS & HTTPS:** Configure custom domain with valid TLS certificate; verify `NODE_ENV=production` HTTPS redirect & HSTS.
3. **Environment variables:** Set all required keys from `.env.example` / `docs/v2/ENVIRONMENT_CONFIGURATION.md` in the host secret manager (never commit `.env`).
4. **Pre-deployment backup:** Take a point-in-time / `pg_dump -Fc` backup before any migration on an existing database.
5. **Run migrations:** Execute PostgreSQL migrations `001`–`010` via `node server/db/migrate_pg.js` (or `runPgMigrations()`).
6. **Deploy Web + API:** Deploy `api/index.js` + static `client/` (Vercel via `vercel.json` or Node 24 container running `npm start`).
7. **Verify probes:** Confirm `GET /api/health` (`200`) and `GET /api/ready` (`200`, `db: connected`).
8. **Deploy standalone worker:** Schedule `node server/worker/evaluator-worker.js --once` every 5 minutes on an independent host/cron (never inside serverless request handlers).
9. **Bootstrap first organization:** Register initial org via `/pages/login.html` / `POST /api/v1/auth/register` (12+ char password).
10. **Five-role smoke test:** Verify Admin, Operations Manager, Site/Crew Supervisor, Maintenance Staff, and Field Worker (mobile viewport) flows.
11. **Monitoring & ownership:** Configure uptime probe on `/api/ready`, alert on `5xx` spikes, and review `worker_job_runs` failures (`MAX_RETRIES_EXCEEDED` / `LEASE_EXPIRED_RECOVERED`).
12. **Rollback criteria & steps:** Roll back app deploy immediately if `/api/ready` fails, auth/CSRF regresses, or cross-org isolation fails. **Never** run destructive down-migrations blindly — restore from the pre-deployment `pg_dump` into a clean DB after data-loss analysis.
13. **Emergency credential rotation:** Rotate `COOKIE_SECRET` (invalidates all active sessions), DB password, private storage keys, and compromised BLE gateway tokens (`POST /api/v1/ble/gateways/:id/revoke`).
