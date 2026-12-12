# MyAsset Connect (Phase 8 Python BLE Gateway)

Independently runnable Python gateway that scans compatible BLE advertisements using `bleak` and uploads observations + heartbeats to MyAsset over authenticated HTTPS.

> **Important:** Do **not** run BLE scanning inside Vercel serverless functions. Run MyAsset Connect on a Bluetooth-capable Windows or Linux computer.

## Setup (Windows PowerShell)
```powershell
cd gateway\myasset_connect
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

## Configuration (Environment Variables)
- `MYASSET_API_BASE`: Base URL of your MyAsset API (e.g. `https://your-domain.example`)
- `MYASSET_GATEWAY_TOKEN`: Server-issued `macgw_...` credential (never commit to Git!)
- `MYASSET_BUFFER_PATH`: Local SQLite queue file path (default `gateway_buffer.sqlite`)

## Running Unit Tests (no BLE hardware required)
```powershell
python -m unittest discover -s tests
```

## Limitations
- RSSI is a noisy signal indicator (`STRONG`/`MODERATE`/`WEAK`/`VERY_WEAK`), **not** an accurate distance in meters.
- Missing BLE advertisements indicate uncertain detection (`NOT_RECENTLY_DETECTED`), **not** confirmed theft.
- Standard consumer trackers with proprietary/encrypted protocols are not supported unless explicitly verified.
