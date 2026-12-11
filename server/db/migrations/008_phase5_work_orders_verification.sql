-- Phase 5: Universal Work Orders, Task Distribution, Configurable Verification & Evidence Storage (SQLite)

-- 1. Work Orders
CREATE TABLE IF NOT EXISTS work_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    work_type_id INTEGER,
    zone_id INTEGER,
    responsible_ops_user_id INTEGER,
    assigned_supervisor_user_id INTEGER,
    priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
    scheduled_start DATETIME,
    due_date DATETIME,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PLANNED', 'ACTIVE', 'ON_HOLD', 'PENDING_VERIFICATION', 'COMPLETED', 'CANCELLED')),
    team_id INTEGER,
    verification_requirements_json TEXT,
    hold_reason TEXT,
    cancel_reason TEXT,
    reschedule_reason TEXT,
    created_by_user_id INTEGER NOT NULL,
    completed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (work_type_id) REFERENCES work_types(id) ON DELETE SET NULL,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL,
    FOREIGN KEY (responsible_ops_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (assigned_supervisor_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_orders_org_code ON work_orders(organization_id, code);
CREATE INDEX IF NOT EXISTS idx_work_orders_org_status ON work_orders(organization_id, status);

-- 2. Work Order Resource Allocations (links employees, assets & existing reservations)
CREATE TABLE IF NOT EXISTS work_order_resources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    work_order_id INTEGER NOT NULL,
    employee_id INTEGER,
    asset_id INTEGER,
    reservation_id INTEGER,
    role_note TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
    FOREIGN KEY (reservation_id) REFERENCES asset_reservations(id) ON DELETE SET NULL
);

-- 3. Extend tasks for Work Order linkage, canonical states & verification
ALTER TABLE tasks ADD COLUMN work_order_id INTEGER REFERENCES work_orders(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'MEDIUM';
ALTER TABLE tasks ADD COLUMN scheduled_start DATETIME;
ALTER TABLE tasks ADD COLUMN submitted_at DATETIME;
ALTER TABLE tasks ADD COLUMN verified_at DATETIME;
ALTER TABLE tasks ADD COLUMN verified_by_user_id INTEGER;
ALTER TABLE tasks ADD COLUMN verification_requirements_json TEXT;
ALTER TABLE tasks ADD COLUMN hold_reason TEXT;
ALTER TABLE tasks ADD COLUMN cancel_reason TEXT;
ALTER TABLE tasks ADD COLUMN blocker_reason TEXT;
ALTER TABLE tasks ADD COLUMN updated_at DATETIME;

-- Normalize legacy task states safely
UPDATE tasks SET status = 'IN_PROGRESS' WHERE status = 'IN PROGRESS';
UPDATE tasks SET status = 'SUBMITTED' WHERE status = 'VERIFICATION';

-- 4. Task Submissions & Verification History
CREATE TABLE IF NOT EXISTS task_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    task_id INTEGER NOT NULL,
    submitted_by_user_id INTEGER NOT NULL,
    employee_id INTEGER,
    attempt_number INTEGER NOT NULL DEFAULT 1,
    completion_notes TEXT,
    measurements_json TEXT,
    qr_confirmed_asset_id INTEGER,
    evidence_snapshot_json TEXT,
    requirements_snapshot_json TEXT,
    status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'VERIFIED', 'CORRECTION_REQUESTED')),
    submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    FOREIGN KEY (submitted_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE SET NULL,
    FOREIGN KEY (qr_confirmed_asset_id) REFERENCES assets(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_task_submissions_task ON task_submissions(organization_id, task_id, attempt_number);

CREATE TABLE IF NOT EXISTS task_verification_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    task_id INTEGER NOT NULL,
    submission_id INTEGER NOT NULL,
    reviewer_user_id INTEGER NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('VERIFIED', 'CORRECTION_REQUESTED')),
    notes TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    FOREIGN KEY (submission_id) REFERENCES task_submissions(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewer_user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 5. Extend task_evidence with private storage metadata
ALTER TABLE task_evidence ADD COLUMN organization_id INTEGER;
ALTER TABLE task_evidence ADD COLUMN submission_id INTEGER;
ALTER TABLE task_evidence ADD COLUMN evidence_type TEXT NOT NULL DEFAULT 'PHOTO';
ALTER TABLE task_evidence ADD COLUMN original_filename TEXT;
ALTER TABLE task_evidence ADD COLUMN mime_type TEXT;
ALTER TABLE task_evidence ADD COLUMN file_size INTEGER;
ALTER TABLE task_evidence ADD COLUMN storage_key TEXT;
ALTER TABLE task_evidence ADD COLUMN storage_provider TEXT NOT NULL DEFAULT 'LOCAL';
ALTER TABLE task_evidence ADD COLUMN uploaded_by_user_id INTEGER;

-- 6. Offline Task Sync Log (idempotency)
CREATE TABLE IF NOT EXISTS work_offline_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    employee_id INTEGER,
    task_id INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    client_timestamp DATETIME NOT NULL,
    server_received_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    payload_json TEXT,
    sync_status TEXT NOT NULL,
    sync_reason TEXT,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_offline_idempotency ON work_offline_events(organization_id, idempotency_key);

-- 7. Work Exception Requests
CREATE TABLE IF NOT EXISTS work_exception_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    work_order_id INTEGER,
    task_id INTEGER,
    requested_by_user_id INTEGER NOT NULL,
    exception_type TEXT NOT NULL,
    reason TEXT NOT NULL,
    requested_due_date DATETIME,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    reviewed_by_user_id INTEGER,
    review_notes TEXT,
    reviewed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
