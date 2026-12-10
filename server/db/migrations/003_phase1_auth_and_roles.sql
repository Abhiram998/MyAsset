-- Migration 003: Phase 1.1 Authentication Hardening & Idempotent System Roles

-- 1. Ensure the 5 fixed system roles exist on fresh SQLite databases without manual demo seeding
INSERT OR IGNORE INTO roles (name, description) VALUES ('ADMIN', 'Full company access');
INSERT OR IGNORE INTO roles (name, description) VALUES ('OPERATIONS MANAGER', 'Runs day-to-day operations');
INSERT OR IGNORE INTO roles (name, description) VALUES ('SITE / CREW SUPERVISOR', 'Scoped to assigned sites/zones and crew');
INSERT OR IGNORE INTO roles (name, description) VALUES ('MAINTENANCE STAFF', 'Focused on maintenance');
INSERT OR IGNORE INTO roles (name, description) VALUES ('FIELD WORKER', 'Focused on assigned work');

-- 2. Account status and session revocation versioning on users
ALTER TABLE users ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN updated_at DATETIME;

CREATE INDEX IF NOT EXISTS idx_users_org_active ON users(organization_id, is_active);
