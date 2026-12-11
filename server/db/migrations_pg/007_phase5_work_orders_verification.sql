-- Phase 5: Universal Work Orders, Task Distribution, Configurable Verification & Evidence Storage (PostgreSQL)

-- 1. Work Orders
CREATE TABLE IF NOT EXISTS work_orders (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    work_type_id INTEGER REFERENCES work_types(id) ON DELETE SET NULL,
    zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
    responsible_ops_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    assigned_supervisor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
    scheduled_start TIMESTAMPTZ,
    due_date TIMESTAMPTZ,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PLANNED', 'ACTIVE', 'ON_HOLD', 'PENDING_VERIFICATION', 'COMPLETED', 'CANCELLED')),
    team_id INTEGER REFERENCES teams(id) ON DELETE SET NULL,
    verification_requirements_json TEXT,
    hold_reason TEXT,
    cancel_reason TEXT,
    reschedule_reason TEXT,
    created_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_orders_org_code ON work_orders(organization_id, code);
CREATE INDEX IF NOT EXISTS idx_work_orders_org_status ON work_orders(organization_id, status);

-- 2. Work Order Resources
CREATE TABLE IF NOT EXISTS work_order_resources (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    work_order_id INTEGER NOT NULL REFERENCES work_orders(id) ON DELETE CASCADE,
    employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
    asset_id INTEGER REFERENCES assets(id) ON DELETE CASCADE,
    reservation_id INTEGER REFERENCES asset_reservations(id) ON DELETE SET NULL,
    role_note TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 3. Extend tasks
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS work_order_id INTEGER REFERENCES work_orders(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'MEDIUM';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS scheduled_start TIMESTAMPTZ;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS verified_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS verification_requirements_json TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS hold_reason TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS blocker_reason TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

UPDATE tasks SET status = 'IN_PROGRESS' WHERE status = 'IN PROGRESS';
UPDATE tasks SET status = 'SUBMITTED' WHERE status = 'VERIFICATION';

-- 4. Task Submissions & Verification History
CREATE TABLE IF NOT EXISTS task_submissions (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    submitted_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
    attempt_number INTEGER NOT NULL DEFAULT 1,
    completion_notes TEXT,
    measurements_json TEXT,
    qr_confirmed_asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    evidence_snapshot_json TEXT,
    requirements_snapshot_json TEXT,
    status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'VERIFIED', 'CORRECTION_REQUESTED')),
    submitted_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_task_submissions_task ON task_submissions(organization_id, task_id, attempt_number);

CREATE TABLE IF NOT EXISTS task_verification_history (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    submission_id INTEGER NOT NULL REFERENCES task_submissions(id) ON DELETE CASCADE,
    reviewer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('VERIFIED', 'CORRECTION_REQUESTED')),
    notes TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 5. Extend task_evidence
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS submission_id INTEGER REFERENCES task_submissions(id) ON DELETE SET NULL;
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS evidence_type TEXT NOT NULL DEFAULT 'PHOTO';
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS original_filename TEXT;
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS mime_type TEXT;
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS file_size INTEGER;
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS storage_key TEXT;
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT 'LOCAL';
ALTER TABLE task_evidence ADD COLUMN IF NOT EXISTS uploaded_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- 6. Offline Task Sync Log
CREATE TABLE IF NOT EXISTS work_offline_events (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    client_timestamp TIMESTAMPTZ NOT NULL,
    server_received_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    payload_json TEXT,
    sync_status TEXT NOT NULL,
    sync_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_offline_idempotency ON work_offline_events(organization_id, idempotency_key);

-- 7. Work Exception Requests
CREATE TABLE IF NOT EXISTS work_exception_requests (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    work_order_id INTEGER REFERENCES work_orders(id) ON DELETE CASCADE,
    task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
    requested_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exception_type TEXT NOT NULL,
    reason TEXT NOT NULL,
    requested_due_date TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    review_notes TEXT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
