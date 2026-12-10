-- Migration 002 (PostgreSQL): Phase 1.1 Authentication Hardening & Idempotent System Roles

INSERT INTO roles (name, description) VALUES
    ('ADMIN', 'Full company access'),
    ('OPERATIONS MANAGER', 'Runs day-to-day operations'),
    ('SITE / CREW SUPERVISOR', 'Scoped to assigned sites/zones and crew'),
    ('MAINTENANCE STAFF', 'Focused on maintenance'),
    ('FIELD WORKER', 'Focused on assigned work')
ON CONFLICT (name) DO NOTHING;

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS idx_users_org_active ON users(organization_id, is_active);
