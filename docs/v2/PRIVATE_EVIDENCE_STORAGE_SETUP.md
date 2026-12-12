# MyAsset V2.0 — Private Evidence Storage Setup (Cloudflare R2 / S3)

**Current Adapter Status:** `IMPLEMENTED_AND_MOCK_TESTED` / **`NOT_LIVE_VERIFIED`** (no bucket created in Phase 11A).

## Required Bucket Security Settings
1. Create a **private** bucket (e.g., `myasset-evidence-prod`) with **public access disabled** and **no public `r2.dev` / website URL**.
2. Create an **API token scoped solely to that bucket** (Object Read & Write — no account-wide or bucket-list admin permissions).
3. Configure lifecycle rules matching `EVIDENCE_RETENTION_DAYS` (e.g., 365 days) and enable versioning where supported.

## Required Environment Variables (Secret Manager Only)
```text
STORAGE_PROVIDER=r2
S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
S3_BUCKET=myasset-evidence-prod
S3_REGION=auto
S3_ACCESS_KEY_ID=<SCOPED_KEY_ID>
S3_SECRET_ACCESS_KEY=<SCOPED_SECRET_KEY>
```

## Security Guarantees in `S3CompatibleStorageProvider`
- AWS Signature V4 (`crypto` + `fetch`, zero extra npm dependencies).
- Enforces `https://` and blocks SSRF targets (`169.254.169.254`, RFC1918, `.internal`, loopback) in production.
- Opaque `org_<id>/<uuid>.<ext>` keys; cross-org and traversal attempts fail with `403` **before** any remote HTTP request.
- Never returns or logs secret keys or public object URLs.
- Failed uploads throw `502` so DB evidence metadata is not marked completed.
- Rotate credentials by issuing a new scoped key pair, updating the secret manager, redeploying, verifying upload/download, and revoking the old key.
