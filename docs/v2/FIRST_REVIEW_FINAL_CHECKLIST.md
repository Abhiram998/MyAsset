# MyAsset V2.0 — First Review Final Demo Checklist (15 December 2026)

This runbook documents the **completely isolated local demonstration environment** in `.local-review-demo/` (Git-ignored). It does **not** connect to V1 Production, Neon staging PostgreSQL, local PostgreSQL (`myasset_v2_test`), or `main`.

> [!IMPORTANT]
> **Security Hygiene:** No passwords, cookie secrets, or `macgw_` gateway tokens are stored in this document or committed to Git. Gateway credentials live exclusively in `.local-review-demo/demo_tokens.json` with restricted Windows file permissions.

---

## 1. Pre-Demo Preparation (2 Minutes Before Judges Arrive)

### A. Phone Settings (iQOO Z9 — nRF Connect)
1. Open **nRF Connect** → **Advertiser** tab.
2. Enable **`MyAsset-Demo-01`** with:
   - **Manufacturer Company ID**: `0xFFFF`
   - **Manufacturer Data**: `010203040506`
   - **Advertising Interval**: `250 ms`
   - **Connectable**: Off (Non-connectable)
3. Ensure **Bluetooth** is enabled on both the iQOO Z9 and the Windows laptop.

### B. Reset Demo Database to Clean Opening State (If Needed)
Run from `C:\Users\Abhi\Projects\MyAsset` (when the demo server is stopped):
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\.local-review-demo\reset-demo-db.ps1
```
Expected opening state: `assets: 1`, `ble_tags: 1`, `ble_gateways: 2`, `ble_observations: 0`, `open_exceptions: 0` (automatic backup saved in `.local-review-demo\backups\`).

### C. Start the Isolated Demo Server
Open **Terminal 1** in `C:\Users\Abhi\Projects\MyAsset`:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\.local-review-demo\start-demo-server.ps1
```
Wait for:
`MyAsset V2 First Review Demo Server ready at http://127.0.0.1:3097`

---

## 2. Exact Browser URL & UI Click Path

1. Open **Google Chrome / Edge** to:
   `http://127.0.0.1:3097/pages/login.html`
2. Sign in with the synthetic **`ReviewDemoOrg`** Admin account created for `.local-review-demo/`.
3. You land on **`/pages/overview.html`** (`MyAsset — Overview`):
   - Show **`Total Assets: 1`** and **`Recent Assets`** (`Demo Laptop 001` / `LAPTOP-001` / `Zone A` / `Available`).
   - *Note:* Overview's `Operational Monitoring` card reports `BLE: NOT_MONITORED (Phase 8)` and does not list BLE movement exceptions directly.
4. In the left **Sidebar** under **`MANAGE`**, click **`BLE Gateways`** (`/pages/ble-monitoring.html`).
5. On **`BLE Gateways & Asset Monitoring`**, show all three sections:
   - **`Registered Gateways`**: `GW-001 — Laptop-GW-ZoneA` (`Zone A`) and `GW-002 — Simulated-GW-ZoneB` (`Zone B`).
   - **`Enrolled BLE Tags`**: `MFG:FFFF:010203040506 (IBEACON) → Demo Laptop 001`.
   - **`Movement & Monitoring Exceptions`**: Initially empty (`0` open exceptions) after reset.

---

## 3. Live Demo Commands (Terminal 2)

Open **Terminal 2** in `C:\Users\Abhi\Projects\MyAsset` while Terminal 1 keeps the server running.

### Step 1 — Real BLE Detection in Zone A (Live Hardware)
With `MyAsset-Demo-01` broadcasting on the iQOO Z9:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\.local-review-demo\run-real-ble-zone-a.ps1
```
- Expected output: `DETECTED=true`, `TAG=MFG:FFFF:010203040506`, live `RSSI` (e.g. `-35` to `-65` dBm), `UPLOAD_HTTP=200`, `ACCEPTED=1`, `EXCEPTIONS_RAISED=0`.
- Refresh **`BLE Gateways`** (`/pages/ble-monitoring.html`) → tag status updates to **`Detection: DETECTED`**.

### Step 2 — Simulated Unauthorized Movement in Zone B
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\.local-review-demo\run-simulated-zone-b.ps1
```
- Expected output: `[SIMULATED ZONE B MOVEMENT]`, `UPLOAD_HTTP=200`, `ACCEPTED=1`, `EXCEPTIONS_RAISED=1`.
- Refresh **`BLE Gateways`** → **`Movement & Monitoring Exceptions`** shows **1** **`OPEN`** **`UNEXPECTED_ZONE_OBSERVATION`** entry.

### Step 3 — Prove Duplicate Exception Suppression & Resolution
Run the Zone B simulation a **second** time:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\.local-review-demo\run-simulated-zone-b.ps1
```
- Expected output: `ACCEPTED=1`, `EXCEPTIONS_RAISED=0` (duplicate open exception prevented).
- Refresh **`BLE Gateways`** → still **1** `OPEN` exception.
- Click **`Resolve`** on the exception row → transitions immediately to **`RESOLVED`** with toast `Exception resolved`.

### Step 4 — Stop Server Cleanly After Demo
Press **`Ctrl+C`** in **Terminal 1**.

---

## 4. Required Screenshots to Keep Ready
1. **Overview page (`/pages/overview.html`)**: Showing `ReviewDemoOrg` and `Demo Laptop 001` in `Zone A`.
2. **BLE Gateways before Zone B (`/pages/ble-monitoring.html`)**: Showing `MFG:FFFF:010203040506` `DETECTED` in `Zone A` with `0` open exceptions.
3. **BLE Gateways after Zone B (`/pages/ble-monitoring.html`)**: Showing **1** `OPEN` `UNEXPECTED_ZONE_OBSERVATION` exception.
4. **BLE Gateways after Resolve**: Showing the exception transitioned to `RESOLVED`.

---

## 5. Concise 7-Minute Speaking Script

- **0:00–1:00 — Problem & Product Vision:**
  "MyAsset V2.0 is an industry-independent asset and workforce management platform. Organizations need visibility into physical assets, custody, maintenance safety, and movement without relying on expensive proprietary hardware."
- **1:00–2:30 — Architecture & BLE Approach:**
  "For asset monitoring, we built **MyAsset Connect** — a lightweight Python BLE gateway using `bleak` that runs on existing site computers. Importantly, we normalize manufacturer advertisement data (`MFG:FFFF:010203040506`) rather than relying on rotating phone MAC addresses."
- **2:30–4:30 — Live Hardware Demo (Zone A):**
  "Here is our synthetic organization `ReviewDemoOrg` with `Demo Laptop 001` assigned to `Zone A`. My phone is broadcasting a real BLE advertisement right now. When I run our Zone A gateway scanner, it captures the live RSSI, authenticates with a per-gateway bearer token, and ingests the observation — `ACCEPTED=1, EXCEPTIONS_RAISED=0` because the asset is in its expected zone."
- **4:30–6:00 — Simulated Zone B Movement & Deduplication:**
  "To demonstrate movement detection without a second physical laptop, I'll explicitly simulate an authenticated observation from `GW-002` in `Zone B` where no approved transfer exists. Refreshing `BLE Gateways` shows one `OPEN` `UNEXPECTED_ZONE_OBSERVATION` exception. Sending a second observation from `Zone B` returns `EXCEPTIONS_RAISED=0` — preventing alert fatigue — and an administrator can resolve it directly in the UI."
- **6:00–7:00 — Honest Scope & Next Steps:**
  "We intentionally scope this as zone-level gateway presence and movement exception detection — not indoor GPS or theft-proof tracking — backed by strict multi-tenant isolation, audit logging, and offline gateway buffering."

---

## 6. Common Troubleshooting & Emergency Offline Fallback

| Issue | Fix |
| :--- | :--- |
| **`running scripts is disabled on this system`** | Always include `-ExecutionPolicy Bypass -File ...` as shown above. |
| **`Port 3097 is already in use`** | Close any previous demo terminal (`Ctrl+C`) or stop the process holding port `3097`. |
| **`NOT DETECTED` during Zone A scan** | Verify nRF Connect `MyAsset-Demo-01` is ON, Company ID `0xFFFF`, data `010203040506`, and Windows Bluetooth is ON. |
| **Gateway shows `Health: OFFLINE` in UI** | Gateway health reflects recent heartbeat freshness; re-run `run-real-ble-zone-a.ps1` or `run-simulated-zone-b.ps1` right before refreshing. |
| **Emergency Offline / Bluetooth Failure Fallback** | If venue RF interference blocks live BLE scanning, state clearly that Bluetooth scanning is unavailable, explain `scanner.py` using the 5 passing Python unit tests (`gateway\myasset_connect\.venv\Scripts\python.exe -m unittest discover -s gateway\myasset_connect\tests -v`), and run `run-simulated-zone-b.ps1` to demonstrate the authenticated gateway API and exception workflow. |

---

## 7. Implemented vs. Simulated Boundaries

- **Real / Implemented:**
  - Live iQOO Z9 BLE advertisement reception via Windows Bluetooth adapter and `gateway/myasset_connect/scanner.py` (`MFG:FFFF:010203040506`).
  - Authenticated Python `GatewayClient` heartbeat + batch observation ingestion (`POST /api/v1/ble/ingest/observations`).
  - Backend zone-mismatch evaluation (`UNEXPECTED_ZONE_OBSERVATION`), open-exception deduplication, and UI resolution (`/pages/ble-monitoring.html`).
- **Simulated for Single-Laptop Review:**
  - `GW-002 (Simulated-GW-ZoneB)` submits a synthetic observation via the real authenticated gateway endpoint to represent a second physical gateway in Zone B.
  - Organization (`ReviewDemoOrg`), asset (`Demo Laptop 001`), and Admin account are synthetic local demo data isolated in `.local-review-demo/demo_review.sqlite`.
