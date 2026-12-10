/**
 * CSV Export & Formula Injection Neutralization Utility
 */
const FORMULA_PREFIX_RE = /^[\s\u0000]*[=+\-@\t\r]/;

function sanitizeCsvCell(value) {
    if (value === null || value === undefined) {
        return '""';
    }
    let str = String(value);
    if (FORMULA_PREFIX_RE.test(str)) {
        str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
}

function toSafeCsv(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
        return '';
    }
    const headers = Object.keys(rows[0]).map(h => sanitizeCsvCell(h)).join(',');
    const lines = rows.map(row =>
        Object.values(row).map(v => sanitizeCsvCell(v)).join(',')
    );
    return `${headers}\n${lines.join('\n')}`;
}

module.exports = {
    sanitizeCsvCell,
    toSafeCsv
};
