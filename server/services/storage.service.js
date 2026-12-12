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

function isBlockedSsrfHost(hostname, allowLoopbackDev = false) {
    const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (!h) return true;
    if (h === '169.254.169.254' || h === '0.0.0.0' || h === 'metadata.google.internal' || h.endsWith('.internal')) return true;
    // RFC1918, link-local, CGNAT, loopback IPv4
    if (/^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
    if (/^169\.254\./.test(h) || /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(h)) return true;
    // IPv6 ULA (fc00::/7), link-local (fe80::/10), and IPv4-mapped IPv6 (::ffff:...)
    if (/^(fc|fd|fe[89ab])/i.test(h) || /^::ffff:/i.test(h)) return true;
    const isLoopback = h === 'localhost' || h === '127.0.0.1' || /^127\./.test(h) || h === '::1';
    if (isLoopback && !allowLoopbackDev) return true;
    return false;
}

function validateS3Endpoint(endpoint, isProduction = process.env.NODE_ENV === 'production') {
    let parsed;
    try {
        parsed = new URL(endpoint);
    } catch (_) {
        const err = new Error('Invalid S3 storage endpoint URL');
        err.status = 500;
        throw err;
    }
    if (parsed.username || parsed.password) {
        const err = new Error('S3 storage endpoint must not contain embedded userinfo credentials');
        err.status = 400;
        throw err;
    }
    if (parsed.search || parsed.hash) {
        const err = new Error('S3 storage endpoint must not contain query parameters or fragments');
        err.status = 400;
        throw err;
    }
    if (isProduction && parsed.protocol !== 'https:') {
        const err = new Error('S3 storage endpoint must use https:// in production');
        err.status = 500;
        throw err;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        const err = new Error('Unsupported S3 storage endpoint protocol');
        err.status = 500;
        throw err;
    }
    if (isBlockedSsrfHost(parsed.hostname, !isProduction)) {
        const err = new Error('Disallowed S3 storage endpoint host');
        err.status = 400;
        throw err;
    }
    return parsed;
}

function hmacSha256(key, data, encoding) {
    const h = crypto.createHmac('sha256', key).update(data);
    return encoding ? h.digest(encoding) : h.digest();
}

function sha256Hex(data) {
    return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeS3Key(key) {
    return String(key).split('/').map(seg => encodeURIComponent(seg)).join('/');
}

/**
 * Zero-dependency AWS Signature V4 S3-compatible private object storage adapter.
 * Compatible with Cloudflare R2, AWS S3, MinIO, etc.
 * NOTE: Status is NOT_LIVE_VERIFIED until tested against a real private bucket.
 */
class S3CompatibleStorageProvider {
    constructor({
        endpoint,
        bucket,
        accessKeyId,
        secretAccessKey,
        region = 'auto',
        fetchImpl = global.fetch,
        providerName = 'S3_COMPATIBLE'
    }) {
        if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
            const err = new Error('S3 storage configuration is incomplete');
            err.status = 503;
            err.code = 'LIVE_STORAGE_NOT_CONFIGURED';
            throw err;
        }
        this.name = providerName;
        this.endpointUrl = validateS3Endpoint(endpoint);
        this.bucket = String(bucket).trim();
        this.accessKeyId = String(accessKeyId).trim();
        this.secretAccessKey = String(secretAccessKey).trim();
        this.region = String(region || 'auto').trim();
        this.fetchImpl = fetchImpl;
    }

    _assertOrgKey(organizationId, storageKey) {
        const expectedPrefix = `org_${Number(organizationId)}/`;
        const k = String(storageKey || '');
        if (!k || !k.startsWith(expectedPrefix) || k.includes('..') || k.includes('\\') || k.startsWith('/')) {
            const err = new Error('Access denied: invalid organization storage key');
            err.status = 403;
            throw err;
        }
        return k;
    }

    _buildSignedRequest({ method, storageKey, bodyBuffer = Buffer.alloc(0), contentType = null, now = new Date() }) {
        const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
        const dateStamp = amzDate.slice(0, 8);
        const canonicalUri = `/${encodeURIComponent(this.bucket)}/${encodeS3Key(storageKey)}`;
        const host = this.endpointUrl.host;
        const payloadHash = sha256Hex(bodyBuffer);

        const headers = {
            host,
            'x-amz-content-sha256': payloadHash,
            'x-amz-date': amzDate
        };
        if (contentType) headers['content-type'] = contentType;

        const sortedHeaderKeys = Object.keys(headers).sort();
        const canonicalHeaders = sortedHeaderKeys.map(k => `${k}:${headers[k]}\n`).join('');
        const signedHeaders = sortedHeaderKeys.join(';');
        const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');

        const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`;
        const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

        const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp);
        const kRegion = hmacSha256(kDate, this.region);
        const kService = hmacSha256(kRegion, 's3');
        const kSigning = hmacSha256(kService, 'aws4_request');
        const signature = hmacSha256(kSigning, stringToSign, 'hex');

        const reqHeaders = {
            'x-amz-content-sha256': payloadHash,
            'x-amz-date': amzDate,
            Authorization: `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
        };
        if (contentType) reqHeaders['Content-Type'] = contentType;

        const url = `${this.endpointUrl.origin}${canonicalUri}`;
        return { url, headers: reqHeaders };
    }

    async putObject({ organizationId, filename, mimeType, buffer }) {
        const { safeName, normMime, mappedExt, size } = validateUpload({ filename, mimeType, buffer });
        const key = `org_${Number(organizationId)}/${crypto.randomUUID()}.${mappedExt}`;
        const { url, headers } = this._buildSignedRequest({
            method: 'PUT',
            storageKey: key,
            bodyBuffer: buffer,
            contentType: normMime
        });
        let res;
        try {
            res = await this.fetchImpl(url, {
                method: 'PUT',
                headers,
                body: buffer,
                redirect: 'error',
                signal: AbortSignal.timeout(15000)
            });
        } catch (_) {
            const err = new Error('Evidence storage upload failed');
            err.status = 502;
            throw err;
        }
        if (!res.ok) {
            const err = new Error(`Evidence storage upload rejected (HTTP ${res.status})`);
            err.status = 502;
            throw err;
        }
        return {
            provider: this.name,
            storage_key: key,
            original_filename: safeName,
            mime_type: normMime,
            file_size: size
        };
    }

    async getObject({ organizationId, storageKey }) {
        const key = this._assertOrgKey(organizationId, storageKey);
        const { url, headers } = this._buildSignedRequest({ method: 'GET', storageKey: key });
        let res;
        try {
            res = await this.fetchImpl(url, {
                method: 'GET',
                headers,
                redirect: 'error',
                signal: AbortSignal.timeout(15000)
            });
        } catch (_) {
            const err = new Error('Evidence storage retrieval failed');
            err.status = 502;
            throw err;
        }
        if (res.status === 404) {
            const err = new Error('Evidence file not found in storage');
            err.status = 404;
            throw err;
        }
        if (!res.ok) {
            const err = new Error(`Evidence storage retrieval rejected (HTTP ${res.status})`);
            err.status = 502;
            throw err;
        }
        const ab = await res.arrayBuffer();
        return Buffer.from(ab);
    }

    async deleteObject({ organizationId, storageKey }) {
        let key;
        try {
            key = this._assertOrgKey(organizationId, storageKey);
        } catch (_) {
            return false;
        }
        const { url, headers } = this._buildSignedRequest({ method: 'DELETE', storageKey: key });
        let res;
        try {
            res = await this.fetchImpl(url, {
                method: 'DELETE',
                headers,
                redirect: 'error',
                signal: AbortSignal.timeout(15000)
            });
        } catch (_) {
            return false;
        }
        if (res.status === 404) return false;
        return res.ok;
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

    if (requested === 'r2' || requested === 's3' || requested === 's3_compatible') {
        const endpoint = process.env.S3_ENDPOINT || process.env.R2_ENDPOINT;
        const bucket = process.env.S3_BUCKET || process.env.R2_BUCKET;
        const accessKeyId = process.env.S3_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID;
        const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY;
        const region = process.env.S3_REGION || (requested === 'r2' ? 'auto' : 'us-east-1');
        if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
            return new UnconfiguredRemoteStorageProvider('LIVE_STORAGE_NOT_CONFIGURED');
        }
        return new S3CompatibleStorageProvider({
            endpoint,
            bucket,
            accessKeyId,
            secretAccessKey,
            region,
            providerName: requested === 'r2' ? 'R2' : 'S3_COMPATIBLE'
        });
    }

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
    validateS3Endpoint,
    LocalEvidenceStorageProvider,
    S3CompatibleStorageProvider,
    UnconfiguredRemoteStorageProvider,
    getStorageProvider
};
