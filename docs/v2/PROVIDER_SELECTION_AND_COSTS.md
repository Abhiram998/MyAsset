# MyAsset V2.0 — Production Provider Selection & Cost Comparison

*Verified against current official provider documentation (2026-12). Free tiers, quotas, and payment-method rules are not permanently guaranteed — re-verify before provisioning.*

## Recommended Pilot Architecture (Split Serverless)

| Layer | Recommended Provider | Free Tier (2026) | Key Limits / Notes |
|---|---|---|---|
| **Web + API** | **Vercel (Hobby)** | $0/mo (non-commercial) | 4.5 MB body cap (cap base64 uploads to 3 MB or use presigned direct uploads); no persistent disk; Pro is ~$20/mo for commercial use & 20 MiB beta |
| **PostgreSQL 16** | **Neon (Free)** | $0/mo (no CC required) | **1 GB/project**, 100 CU-hours/mo, scales to zero after 5 min, 5 GB egress, 10 branches. Launch paid rate: ~$0.106/CU-hr + $0.35/GB-mo |
| **Private Object Storage** | **Cloudflare R2 (Free)** | $0/mo (CC usually required for R2) | **10 GB-mo**, 1M Class A ops, 10M Class B ops, **$0 egress**. Overage: $0.015–$0.0185/GB-mo |
| **Scheduled Worker** | **Render Cron / GH Actions / Railway** | Free / low-cost | Run `node server/worker/evaluator-worker.js --once` every 5 min (never inside Vercel request handlers) |

## Simple Alternative (Single Persistent Node Host)
- **Single Node 24 container (Render / Railway / Fly.io)** + **Neon/managed PG** + **Cloudflare R2**:
  - Avoids Vercel's 4.5 MB body cap and serverless cold starts.
  - Can run the API and scheduled evaluator side-by-side.
  - Estimated small pilot: **~$0–$15/mo** (depending on sleep policies & always-on compute).

## Rough Monthly Estimates (Planning Ranges Only)
- **Private Pilot (1–2 orgs, <100 assets, <5 GB evidence):** **$0–$15/mo** (free/entry tiers, subject to sleep/pause & card rules).
- **Small Production Growth (5–20 orgs, 1k–5k assets, 50 GB evidence):** **~$35–$85/mo** (Vercel Pro ~$20 or container ~$7–$25 + Neon Launch ~$15–$35 + R2 ~$1–$2 + worker cron ~$0–$7).
