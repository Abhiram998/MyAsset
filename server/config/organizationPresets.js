/**
 * Universal Organization Configuration & Optional Industry Presets
 * Presets provide suggested defaults only and never impose hardcoding restrictions.
 */

const MODULE_DEFINITIONS = Object.freeze({
    assets: { key: 'assets', required: true, dependsOn: [] },
    tasks: { key: 'tasks', required: false, dependsOn: ['assets'] },
    maintenance: { key: 'maintenance', required: false, dependsOn: ['assets'] },
    reports: { key: 'reports', required: false, dependsOn: ['assets'] },
    workforce: { key: 'workforce', required: false, dependsOn: [] },
    ble_security: { key: 'ble_security', required: false, dependsOn: ['assets'] }
});

const DEFAULT_MODULES = Object.freeze({
    assets: true,
    tasks: true,
    maintenance: true,
    reports: true,
    workforce: false,
    ble_security: false
});

const DEFAULT_POLICIES = Object.freeze({
    attendance: { mode: 'manual', gps_radius_meters: 150, gps_accuracy_tolerance_meters: 200, require_checkout: true, allow_breaks: true, retention_days: 365 },
    work_verification: { require_evidence: false, allowed_evidence_types: ['checklist', 'notes', 'photo'], allow_self_approval: false },
    maintenance: { block_unsafe_allocation: true, require_safety_check: true },
    asset_security: { ble_enabled: false, signal_loss_grace_seconds: 120, require_transfer_approval: true }
});

const DEFAULT_ROLE_LABELS = Object.freeze({
    'ADMIN': 'Admin',
    'OPERATIONS MANAGER': 'Operations Manager',
    'SITE / CREW SUPERVISOR': 'Site / Crew Supervisor',
    'MAINTENANCE STAFF': 'Maintenance Staff',
    'FIELD WORKER': 'Field Worker'
});

const INDUSTRY_PRESETS = Object.freeze({
    general: {
        id: 'general',
        label: 'General Operations',
        terminology: { asset: 'Asset', location: 'Location', zone: 'Zone', worker: 'Field Worker', work_order: 'Work Order' },
        suggested_location_types: ['Facility', 'Warehouse', 'Field Site'],
        suggested_work_types: ['Inspection', 'Deployment', 'General Task']
    },
    construction: {
        id: 'construction',
        label: 'Construction & Contracting',
        terminology: { asset: 'Equipment', location: 'Project Site', zone: 'Work Zone', worker: 'Crew Member', work_order: 'Job Order' },
        suggested_location_types: ['Job Site', 'Equipment Yard', 'Laydown Area'],
        suggested_work_types: ['Site Prep', 'Equipment Inspection', 'Safety Audit']
    },
    manufacturing: {
        id: 'manufacturing',
        label: 'Manufacturing & Plant',
        terminology: { asset: 'Machinery', location: 'Plant', zone: 'Production Line', worker: 'Operator', work_order: 'Work Order' },
        suggested_location_types: ['Plant Floor', 'Tool Crib', 'Assembly Bay'],
        suggested_work_types: ['Preventive Service', 'Calibration', 'Line Check']
    },
    warehousing: {
        id: 'warehousing',
        label: 'Warehousing & Logistics',
        terminology: { asset: 'Handling Unit', location: 'Depot', zone: 'Aisle / Bay', worker: 'Associate', work_order: 'Dispatch Task' },
        suggested_location_types: ['Distribution Center', 'Loading Dock', 'Staging Bay'],
        suggested_work_types: ['Fleet Check', 'Inventory Audit', 'Dock Maintenance']
    },
    healthcare: {
        id: 'healthcare',
        label: 'Healthcare Facilities',
        terminology: { asset: 'Medical Device', location: 'Facility', zone: 'Department / Ward', worker: 'Technician', work_order: 'Service Ticket' },
        suggested_location_types: ['Hospital Wing', 'Biomed Lab', 'Storage Suite'],
        suggested_work_types: ['Biomed Calibration', 'Safety Inspection', 'Sanitization']
    },
    landscaping: {
        id: 'landscaping',
        label: 'Landscaping & Grounds',
        terminology: { asset: 'Equipment', location: 'Property', zone: 'Service Zone', worker: 'Crew Member', work_order: 'Crew Job' },
        suggested_location_types: ['Nursery Yard', 'Client Property', 'Maintenance Shed'],
        suggested_work_types: ['Grounds Maintenance', 'Equipment Prep', 'Seasonal Service']
    }
});

module.exports = {
    MODULE_DEFINITIONS,
    DEFAULT_MODULES,
    DEFAULT_POLICIES,
    DEFAULT_ROLE_LABELS,
    INDUSTRY_PRESETS
};
