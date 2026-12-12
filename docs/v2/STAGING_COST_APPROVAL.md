# MyAsset V2.0 — Staging Cost & Account Approval Matrix

*Quoted in USD from current official provider documentation (2026-12). Free tiers are not permanently guaranteed — verify pricing pages before creating accounts.*

| Service | Plan | Monthly Cost | Card Required? | Free Allowance | What Causes Charges | Cleanup / Cancel |
|---|---|---:|---|---|---|---|
| **Neon PostgreSQL 16** | Free | **$0** | No | 1 GB/project, 100 CU-hrs/mo, 5 GB egress, scale-to-zero after 5 min | Upgrading to Launch (~$0.106/CU-hr + $0.35/GB-mo) | Delete project in Neon console |
| **Cloudflare R2** | Free tier (pay-as-you-go) | **$0** | Typically **Yes** (for R2 activation) | 10 GB-mo, 1M Class A, 10M Class B, **$0 egress** | Exceeding 10 GB ($0.015–$0.0185/GB-mo) or op limits | Empty & delete bucket + revoke API token |
| **Vercel** | Hobby (non-commercial) | **$0** | No | Non-commercial use, 4.5 MB body cap | Upgrading to Pro (~$20/mo/seat) for commercial use | Delete project in Vercel dashboard |
| **Persistent Node Host (Alt)** | Starter/Free container (Render/Railway/Fly) | **$0–$15** | Varies by host | Small dev tier (may sleep) | Always-on instance hours / egress | Delete service in host dashboard |
| **Worker Scheduler** | GH Actions / Render Cron | **$0–$1** | Varies | Free minutes on GH Actions (public/limited private) | Paid cron minutes / dedicated worker | Disable workflow / delete cron job |

## Minimum Owner Approvals Needed Before Provisioning
1. **Web/API host choice:** Vercel Hobby (non-commercial staging only) vs Vercel Pro (~$20/mo) vs persistent Node 24 container (~$0–$15/mo, commercial-eligible).
2. **Neon PostgreSQL 16 Free** staging project approval.
3. **Cloudflare R2 Free tier** private staging bucket approval (confirm payment card readiness).
4. **Worker scheduler choice** (Render Cron / Railway Cron / GitHub Actions cron running `--once` every 5 min).
5. **Upload policy choice:** Keep **700 KB raw** (`1mb` JSON parser) for initial staging, or approve scoped `4.2mb` parser (**3 MB raw**) on the evidence upload route.
6. **Local `myasset_v2_restore_check` DB creation** approval to close `FULL_RESTORE_NOT_VERIFIED`.
