-- Phase 9: Operational Automation, Notifications, Worker Jobs & Scheduled Reports (SQLite)

CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    recipient_user_id INTEGER NOT NULL,
    category TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    source_type TEXT,
    source_id INTEGER,
    source_event_at DATETIME,
    drill_down_url TEXT,
    dedup_key TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP', 'EMAIL', 'PUSH', 'SMS')),
    delivery_status TEXT NOT NULL DEFAULT 'DELIVERED' CHECK (delivery_status IN ('PENDING', 'DELIVERED', 'FAILED', 'NOT_CONFIGURED')),
    read_at DATETIME,
    acknowledged_at DATETIME,
    acknowledged_by_user_id INTEGER,
    is_mandatory BOOLEAN NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (acknowledged_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedup ON notifications(organization_id, recipient_user_id, dedup_key);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(organization_id, recipient_user_id, read_at);

CREATE TABLE IF NOT EXISTS notification_preferences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL UNIQUE,
    enabled_categories_json TEXT,
    min_severity TEXT NOT NULL DEFAULT 'LOW' CHECK (min_severity IN ('LOW', 'MEDIUM', 'HIGH')),
    quiet_hours_start TEXT,
    quiet_hours_end TEXT,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS automation_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    rule_key TEXT NOT NULL,
    event_type TEXT NOT NULL,
    is_enabled BOOLEAN NOT NULL DEFAULT 1,
    severity TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
    target_role TEXT NOT NULL,
    threshold_minutes INTEGER NOT NULL DEFAULT 0,
    escalation_minutes INTEGER,
    updated_by_user_id INTEGER,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_rules_org_key ON automation_rules(organization_id, rule_key);

CREATE TABLE IF NOT EXISTS worker_job_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    job_name TEXT NOT NULL,
    lease_owner TEXT,
    lease_expires_at DATETIME,
    status TEXT NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
    attempts INTEGER NOT NULL DEFAULT 1,
    summary_json TEXT,
    error_message TEXT,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    finished_at DATETIME,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_worker_job_runs_org ON worker_job_runs(organization_id, job_name, started_at);

CREATE TABLE IF NOT EXISTS scheduled_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    report_type TEXT NOT NULL,
    cadence TEXT NOT NULL CHECK (cadence IN ('DAILY', 'WEEKLY', 'MONTHLY')),
    timezone TEXT NOT NULL DEFAULT 'UTC',
    filters_json TEXT,
    delivery_channel TEXT NOT NULL DEFAULT 'IN_APP' CHECK (delivery_channel IN ('IN_APP', 'EMAIL')),
    delivery_status TEXT NOT NULL DEFAULT 'NOT_SCHEDULED' CHECK (delivery_status IN ('NOT_SCHEDULED', 'NOT_CONFIGURED', 'READY', 'FAILED')),
    last_run_at DATETIME,
    next_run_at DATETIME,
    created_by_user_id INTEGER NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_scheduled_reports_org ON scheduled_reports(organization_id, is_active);
