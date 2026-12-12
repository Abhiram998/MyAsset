# MyAsset V2.0 — Private Pilot Test Plan

**All pilot records must be synthetic — do not invite real organizations or send external emails/SMS during the initial pilot.**

## Pilot Scope (1 Synthetic Org + 1 Isolation Canary Org)
1. **Admin:** Register Org A, configure custom role display labels, review audit log & notifications, run report CSV export.
2. **Operations Manager:** Create location + 2 zones, asset category + asset + QR, reservation, work order, approve maintenance & transfer.
3. **Site / Crew Supervisor:** Distribute task, verify submission, request transfer, verify scoped dashboard & zone `403` boundary.
4. **Maintenance Staff (2 techs):** Report safety hazard → confirm `UNSAFE` lock blocks allocation/bypass → Tech 1 repairs → Tech 1 self-clear blocked (`403`) → Tech 2 clears independently.
5. **Field Worker (mobile `390x844`):** Attendance `CHECK_IN`/`CHECK_OUT`, task PNG evidence upload/download (via private endpoint), submit work, request correction, check personal notifications.
6. **Canary Org B:** Confirm `0` assets/work orders/transfers/notifications visible, `403`/`404` on direct Org A IDs, CSV excludes Org A data, cross-org evidence download denied.
7. **Worker Verification:** Trigger `node server/worker/evaluator-worker.js --once` twice; confirm single lease owner, no duplicate notifications, and `COMPLETED` status in `worker_job_runs`.
8. **Optional BLE:** Leave disabled or test only with simulated `MyAsset Connect` until compatible physical BLE tags are approved.
