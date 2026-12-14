# MyAsset V2.0 — First Review BLE Beacon Demonstration Guide (15 Dec 2026)

## 1. Architecture & Safety Notice
- **Important:** `MyAsset Connect` detects **BLE gateway proximity / presence**, **not** GPS tracking, precise indoor geolocation, or confirmed theft.
- **Demo isolation:** Run only against a **synthetic staging/local organization** (never V1 Production).
- **Vercel SSO note:** Because the `v2-dev` Vercel Preview is protected by **Vercel Authentication (`ssoProtection: true`)**, an external Python gateway cannot `POST` directly to the Preview URL without an edge bypass/session cookie. For tomorrow's live laptop demo with `MyAsset Connect`, run the local Node + Neon staging (or local SQLite) server on `http://127.0.0.1:3000` alongside the protected Vercel Preview UI.

---

## 2. Phone Advertiser Setup (iQOO Z9 + nRF Connect)
1. Open **nRF Connect** → **Advertiser** → create/enable advertiser profile:
   - **Manufacturer Data:** Company ID **`0xFFFF`**, Data **`010203040506`**
   - **Interval:** `250 ms`, **Non-connectable** (Random Bluetooth address is fine — `scanner.py` normalizes by manufacturer ID + payload, not rotating MAC).
2. Keep the advertiser toggle **ON** during the live scan (Android may pause advertising if screen locks/battery saver engages).

---

## 3. Register Synthetic Asset, Gateways & Tag
1. Log in as synthetic **Admin** / **Operations Manager** → open **Locations**: create **`Zone A`** (home zone) and **`Zone B`** (adjacent zone).
2. Open **Assets** → create **`Demo Laptop 001`** assigned to **`Zone A`**.
3. Open **BLE Gateways & Monitoring** (`/pages/ble-monitoring.html`):
   - Click **`+ Enroll Gateway`** → **`Laptop-GW-ZoneA`** in **`Zone A`** (copy its `macgw_...` token once; store securely in env, never commit).
   - *(For Zone B movement exception demo)* Enroll **`Simulated-GW-ZoneB`** in **`Zone B`** (copy its `macgw_...` token).
   - Click **`+ Register BLE Tag`** → Tag Identifier: **`MFG:FFFF:010203040506`**, Linked Asset: **`Demo Laptop 001`**.

---

## 4. Part A — Live Real BLE Detection (Zone A)
Run the Windows scanner using the isolated `.venv`:
```powershell
cd C:\Users\Abhi\Projects\MyAsset
$env:MYASSET_API_URL = "http://127.0.0.1:3000"
$env:MYASSET_GATEWAY_TOKEN = "<PASTE_ZONE_A_MACGW_TOKEN>"
& "gateway\myasset_connect\.venv\Scripts\python.exe" -c "import asyncio, sys; sys.path.insert(0, 'gateway/myasset_connect'); import scanner, gateway; st, obs = asyncio.run(scanner.scan_once(8.0)); hits = [o for o in obs if o['tag_identifier'] == 'MFG:FFFF:010203040506']; print('FOUND:', hits); client = gateway.GatewayClient('$env:MYASSET_API_URL', '$env:MYASSET_GATEWAY_TOKEN'); print(client.upload_batch(hits) if hits else 'No beacon seen')"
```
**Expected result:** `Demo Laptop 001` updates `last_seen_at`, `last_zone_id = Zone A`, `last_rssi` (e.g., `-62 dBm`), monitoring state **`DETECTED`**.

---

## 5. Part B — Clearly Labeled Zone B Movement Exception Simulation
Without pretending to have two physical laptops, send one authenticated observation using **`Simulated-GW-ZoneB`**'s real gateway token via `POST /api/v1/ble/ingest/observations`:
```powershell
# Clearly labeled simulated second-gateway observation in Zone B (no active approved transfer!)
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3000/api/v1/ble/ingest/observations" `
  -Headers @{ Authorization = "Bearer <PASTE_ZONE_B_MACGW_TOKEN>" } `
  -ContentType "application/json" `
  -Body (@{ observations = @(@{ idempotency_key = ("demo-zb-" + [guid]::NewGuid().ToString("N")); tag_identifier = "MFG:FFFF:010203040506"; rssi = -59 }) } | ConvertTo-Json -Depth 4)
```
**Expected result:** Backend creates a **`UNEXPECTED_ZONE_OBSERVATION`** exception for `Demo Laptop 001` (because no approved `asset_transfers` record exists moving it to `Zone B`), visible in **BLE Gateways & Monitoring** and **Operational Monitoring** (`/pages/overview.html`).

---

## 6. Offline Resilience Fallback (If Venue Wi-Fi Drops)
If API upload fails, `ObservationBuffer` (`gateway_buffer.sqlite`) persists observations locally across restarts and flushes cleanly once connectivity returns, suppressing duplicates via `idempotency_key`.

---

## 7. Short Talking Points for Judges
> *"MyAsset Connect runs lightweight Python/Bleak on an existing site laptop, normalizes rotating-MAC beacons by manufacturer payload (`MFG:FFFF:010203040506`), buffers observations offline in SQLite, and cross-checks zone sightings against active Asset Transfer approvals — flagging unexpected zone movement without false theft claims."*
