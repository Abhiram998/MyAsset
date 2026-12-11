-- Phase 4: Universal Workforce Management, Scheduling, Attendance & GPS Geofencing (SQLite)

-- 1. Extend employees with employment_status, availability_status, phone, notes
ALTER TABLE employees ADD COLUMN employment_status TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE employees ADD COLUMN availability_status TEXT NOT NULL DEFAULT 'AVAILABLE';
ALTER TABLE employees ADD COLUMN phone TEXT;
ALTER TABLE employees ADD COLUMN notes TEXT;
ALTER TABLE employees ADD COLUMN updated_at DATETIME;

-- 2. Extend employee_zones with assignment dates & active flag + history table
ALTER TABLE employee_zones ADD COLUMN start_date DATE;
ALTER TABLE employee_zones ADD COLUMN end_date DATE;
ALTER TABLE employee_zones ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT 1;
ALTER TABLE employee_zones ADD COLUMN assigned_by_user_id INTEGER;
ALTER TABLE employee_zones ADD COLUMN created_at DATETIME;

CREATE TABLE IF NOT EXISTS employee_location_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL,
    zone_id INTEGER NOT NULL,
    action TEXT NOT NULL,
    start_date DATE,
    end_date DATE,
    changed_by_user_id INTEGER,
    reason TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE CASCADE,
    FOREIGN KEY (changed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- 3. Extend zones with geofence coordinates, radius & optional attendance override
ALTER TABLE zones ADD COLUMN latitude REAL;
ALTER TABLE zones ADD COLUMN longitude REAL;
ALTER TABLE zones ADD COLUMN geofence_radius_m INTEGER DEFAULT 150;
ALTER TABLE zones ADD COLUMN attendance_policy_override TEXT;

-- 4. Teams & Team Memberships
CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    zone_id INTEGER,
    is_active BOOLEAN NOT NULL DEFAULT 1,
    created_by_user_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_org_name_unique ON teams(organization_id, LOWER(name));

CREATE TABLE IF NOT EXISTS team_memberships (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    team_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL,
    is_lead BOOLEAN NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT 1,
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    left_at DATETIME,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_team_memberships_active ON team_memberships(organization_id, team_id, employee_id, is_active);

-- 5. Work Schedules & Assignments
CREATE TABLE IF NOT EXISTS work_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    zone_id INTEGER,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    effective_start_date DATE NOT NULL,
    effective_end_date DATE,
    recurrence_days TEXT,
    break_minutes INTEGER NOT NULL DEFAULT 0,
    grace_minutes INTEGER NOT NULL DEFAULT 15,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'ARCHIVED')),
    responsible_user_id INTEGER,
    created_by_user_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL,
    FOREIGN KEY (responsible_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS schedule_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    schedule_id INTEGER NOT NULL,
    employee_id INTEGER,
    team_id INTEGER,
    start_date DATE NOT NULL,
    end_date DATE,
    is_active BOOLEAN NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (schedule_id) REFERENCES work_schedules(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_schedule_assignments_emp ON schedule_assignments(organization_id, employee_id, is_active);

-- 6. Attendance Sessions, Events & Corrections
CREATE TABLE IF NOT EXISTS attendance_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL,
    zone_id INTEGER,
    schedule_id INTEGER,
    work_date DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'CHECKED_IN' CHECK (status IN ('CHECKED_IN', 'ON_BREAK', 'CHECKED_OUT', 'INCOMPLETE')),
    check_in_at DATETIME NOT NULL,
    check_out_at DATETIME,
    break_started_at DATETIME,
    total_break_minutes INTEGER NOT NULL DEFAULT 0,
    recorded_minutes INTEGER NOT NULL DEFAULT 0,
    is_late BOOLEAN NOT NULL DEFAULT 0,
    late_minutes INTEGER NOT NULL DEFAULT 0,
    verification_status TEXT NOT NULL DEFAULT 'MANUAL' CHECK (verification_status IN ('VERIFIED', 'PENDING_REVIEW', 'SUPERVISOR_CONFIRMED', 'MANUAL', 'REJECTED')),
    supervisor_confirmed_by INTEGER,
    supervisor_confirmed_at DATETIME,
    responsible_user_id INTEGER,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL,
    FOREIGN KEY (schedule_id) REFERENCES work_schedules(id) ON DELETE SET NULL,
    FOREIGN KEY (supervisor_confirmed_by) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (responsible_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_org_date ON attendance_sessions(organization_id, work_date, employee_id);

CREATE TABLE IF NOT EXISTS attendance_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL,
    session_id INTEGER,
    zone_id INTEGER,
    schedule_id INTEGER,
    event_type TEXT NOT NULL CHECK (event_type IN ('CHECK_IN', 'BREAK_START', 'BREAK_END', 'CHECK_OUT')),
    idempotency_key TEXT NOT NULL,
    client_timestamp DATETIME NOT NULL,
    server_received_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    latitude REAL,
    longitude REAL,
    accuracy_m REAL,
    distance_m REAL,
    verification_outcome TEXT NOT NULL CHECK (verification_outcome IN ('VERIFIED', 'PENDING_REVIEW', 'REJECTED', 'MANUAL')),
    verification_reason TEXT,
    is_offline_sync BOOLEAN NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'WEB',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (session_id) REFERENCES attendance_sessions(id) ON DELETE SET NULL,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL,
    FOREIGN KEY (schedule_id) REFERENCES work_schedules(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_events_idempotency ON attendance_events(organization_id, idempotency_key);

CREATE TABLE IF NOT EXISTS attendance_corrections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    session_id INTEGER NOT NULL,
    employee_id INTEGER NOT NULL,
    requested_by_user_id INTEGER NOT NULL,
    reason TEXT NOT NULL,
    requested_check_in_at DATETIME,
    requested_check_out_at DATETIME,
    requested_break_minutes INTEGER,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    reviewed_by_user_id INTEGER,
    review_notes TEXT,
    reviewed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (session_id) REFERENCES attendance_sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reviewed_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_attendance_corrections_org_status ON attendance_corrections(organization_id, status);
