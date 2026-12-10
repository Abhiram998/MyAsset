# MyAsset V2.0 — Development Progress

---

## Current Baseline State
- **Active Workspace:** `C:\Users\Abhi\Projects\MyAsset`
- **Upstream Remote:** `https://github.com/Abhiram998/MyAsset.git`
- **Baseline Tag / Commit:** `v1-baseline` (`76eb6e74bc61881291ef56b2a8153cfa636fdb42` on `main`)
- **Active Branch:** `v2-dev` (`main` untouched)
- **Verified Runtimes:** Git `2.56.1.windows.2`, Node.js `v24.22.3`, npm `11.19.1`, Python `3.12.10`, pip `25.0.1`

---

## Phase Tracker

| Phase | Status | Summary |
|---|---|---|
| **Phase 0** | **Completed** | Initial static repository, security, DB, role, UI/UX, and requirement gap audit. |
| **Phase 0.5** | **Completed** | Tools installed; repo recovered to `C:\Users\Abhi\Projects\MyAsset` (`v2-dev`); `npm ci` + `npm audit` executed; isolated SQLite `api.test.js` passed (21/21 sections); multi-role browser smoke test exposed systemic CSP `script-src-attr 'none'` button breakage, unseeded SQLite `/auth/register` FK failure, `admin.html` `escapeHtml` error, `field.html` `/auth/me` 404, and `settings.html`/`requests.html`/`alerts.html`/`reports.html` contract bugs. |
| **Phase 1** | **Ready / Pending Approval** | Security hardening, tenant/IDOR remediation, CSP/XSS UI repair, DB migration/transaction alignment, server audit log, and org config foundations. |
| **Phases 2–11** | **Planned** | Role optimization, 5D assets, workforce/GPS attendance, work orders/verification/offline, maintenance/transfers, remote monitoring, BLE & `MyAsset Connect`, requests/notifications/reports, full QA, deployment. |

---

## Recovery & Backup Notes
- Original extracted ZIP archive preserved untouched at `C:\Users\Abhi\Downloads\MyAsset-main\MyAsset-main` (verified 0 content differences vs `origin/main` after LF/CRLF normalization).
- Local tag `v1-baseline` marks the unmodified upstream starting point.
- Local `.env` and SQLite databases (`server/db/myasset.sqlite`) are excluded via `.gitignore`.
