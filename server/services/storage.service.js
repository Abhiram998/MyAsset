const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_MIME_TYPES = new Map([
    ['image/jpeg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['application/pdf', 'pdf'],
    ['text/plain', 'txt'],
    ['text/csv', 'csv']
]);

const BLOCKED_EXTENSIONS = new Set([
    '.exe', '.dll', '.bat', '.cmd', '.sh', '.ps1', '.msi', '.js', '.mjs', '.cjs',
    '.html', '.htm', '.svg', '.php', '.py', '.rb', '.pl', '.jar', '.vbs'
]);

const LOCAL_EVIDENCE_ROOT = path.resolve(__dirname, '../storage/evidence');

function verifyMagicBytes(buffer, mimeType) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;
    if (mimeType === 'image/png') {
        return buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    }
    if (mimeType === 'image/jpeg') {
        return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    }
    if (mimeType === 'image/webp') {
        return buffer.length >= 12 && buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP';
    }
    if (mimeType === 'application/pdf') {
        return buffer.length >= 5 && buffer.slice(0, 5).toString('ascii') === '%PDF-';
    }
    if (mimeType === 'text/plain' || mimeType === 'text/csv') {
        // Reject NUL bytes in text files
        return !buffer.includes(0x00);
    }
    return false;
}

function validateUpload({ filename, mimeType, buffer }) {
    const safeName = path.basename(String(filename || 'evidence')).replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = path.extname(safeName).toLowerCase();
    if (BLOCKED_EXTENSIONS.has(ext)) {
        const err = new Error(`Blocked file extension: ${ext}`);
        err.status = 400;
        throw err;
    }
    const normMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    const mappedExt = ALLOWED_MIME_TYPES.get(normMime);
    if (!mappedExt) {
        const err = new Error(`Unsupported file type: ${normMime || 'unknown'}. Allowed: JPEG, PNG, WEBP, PDF, TXT, CSV`);
        err.status = 400;
        throw err;
    }
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        const err = new Error('Uploaded file is empty');
        err.status = 400;
        throw err;
    }
    if (buffer.length > MAX_FILE_SIZE_BYTES) {
        const err = new Error(`File exceeds maximum allowed size of ${MAX_FILE_SIZE_BYTES / (1024 * 1024)} MB`);
        err.status = 413;
        throw err;
    }
    if (!verifyMagicBytes(buffer, normMime)) {
        const err = new Error('File content does not match declared MIME type');
        err.status = 400;
        throw err;
    }
    return { safeName, normMime, mappedExt, size: buffer.length };
}

class LocalEvidenceStorageProvider {
    constructor(rootDir = LOCAL_EVIDENCE_ROOT) {
        this.name = 'LOCAL';
        this.rootDir = rootDir;
    }

    async putObject({ organizationId, filename, mimeType, buffer }) {
        const { safeName, normMime, mappedExt, size } = validateUpload({ filename, mimeType, buffer });
        const orgFolder = `org_${Number(organizationId)}`;
        const key = `${orgFolder}/${crypto.randomUUID()}.${mappedExt}`;
        const fullPath = path.resolve(this.rootDir, key);
        if (!fullPath.startsWith(this.rootDir + path.sep)) {
            const err = new Error('Invalid storage path');
            err.status = 400;
            throw err;
        }
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, buffer);
        return {
            provider: this.name,
            storage_key: key,
            original_filename: safeName,
            mime_type: normMime,
            file_size: size
        };
    }

    async getObject({ organizationId, storageKey }) {
        const expectedPrefix = `org_${Number(organizationId)}/`;
        if (!storageKey || !String(storageKey).startsWith(expectedPrefix) || String(storageKey).includes('..')) {
            const err = new Error('Access denied: invalid organization storage key');
            err.status = 403;
            throw err;
        }
        const fullPath = path.resolve(this.rootDir, storageKey);
        if (!fullPath.startsWith(this.rootDir + path.sep) || !fs.existsSync(fullPath)) {
            const err = new Error('Evidence file not found in storage');
            err.status = 404;
            throw err;
        }
        return fs.readFileSync(fullPath);
    }

    async deleteObject({ organizationId, storageKey }) {
        const expectedPrefix = `org_${Number(organizationId)}/`;
        if (!storageKey || !String(storageKey).startsWith(expectedPrefix) || String(storageKey).includes('..')) {
            return false;
        }
        const fullPath = path.resolve(this.rootDir, storageKey);
        if (fullPath.startsWith(this.rootDir + path.sep) && fs.existsSync(fullPath)) {
            fs.unlinkSync(fullPath);
            return true;
        }
        return false;
    }
}

class UnconfiguredRemoteStorageProvider {
    constructor(reason = 'LIVE_STORAGE_NOT_CONFIGURED') {
        this.name = 'UNCONFIGURED';
        this.reason = reason;
    }

    _fail() {
        const err = new Error('Private production evidence storage is not configured (LIVE_STORAGE_NOT_CONFIGURED)');
        err.status = 503;
        err.code = this.reason;
        throw err;
    }

    async putObject() { return this._fail(); }
    async getObject() { return this._fail(); }
    async deleteObject() { return this._fail(); }
}

function getStorageProvider() {
    const requested = String(process.env.STORAGE_PROVIDER || process.env.EVIDENCE_STORAGE_PROVIDER || '').trim().toLowerCase();
    const isVercel = Boolean(process.env.VERCEL);
    if (requested === 'local' && isVercel) {
        // Ephemeral serverless filesystem must never silently hold production evidence
        return new UnconfiguredRemoteStorageProvider('LOCAL_STORAGE_UNSUPPORTED_ON_VERCEL');
    }
    if (requested === 'local') {
        return new LocalEvidenceStorageProvider();
    }
    if (process.env.NODE_ENV === 'production' || isVercel) {
        return new UnconfiguredRemoteStorageProvider('LIVE_STORAGE_NOT_CONFIGURED');
    }
    return new LocalEvidenceStorageProvider();
}

module.exports = {
    MAX_FILE_SIZE_BYTES,
    ALLOWED_MIME_TYPES,
    validateUpload,
    LocalEvidenceStorageProvider,
    UnconfiguredRemoteStorageProvider,
    getStorageProvider
};
