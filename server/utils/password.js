/**
 * Password Policy & Hashing Utility
 * - Enforces >= 12 character minimum for new/changed passwords (no unnecessary composition rules)
 * - Prevents silent bcrypt 72-byte truncation via SHA-256 pre-hashing (v2sha256$ prefix)
 * - Preserves verification compatibility with legacy bcrypt hashes ($2a$/$2b$/$2y$)
 */
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { MIN_PASSWORD_LENGTH } = require('../config/auth.config');

const V2_PREFIX = 'v2sha256$';
const BCRYPT_ROUNDS = process.env.NODE_ENV === 'test' ? 10 : 12;

function prehashPassword(password) {
    return crypto.createHash('sha256').update(password, 'utf8').digest('base64');
}

function validateNewPassword(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
        return {
            valid: false,
            error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`
        };
    }
    return { valid: true };
}

async function hashPassword(password) {
    const prehashed = prehashPassword(password);
    const bcryptHash = await bcrypt.hash(prehashed, BCRYPT_ROUNDS);
    return `${V2_PREFIX}${bcryptHash}`;
}

async function verifyPassword(password, storedHash) {
    if (typeof password !== 'string' || !storedHash || typeof storedHash !== 'string') {
        return false;
    }
    if (storedHash.startsWith(V2_PREFIX)) {
        const bcryptPart = storedHash.slice(V2_PREFIX.length);
        return await bcrypt.compare(prehashPassword(password), bcryptPart);
    }
    // Legacy raw bcrypt hash compatibility
    return await bcrypt.compare(password, storedHash);
}

module.exports = {
    validateNewPassword,
    hashPassword,
    verifyPassword,
    V2_PREFIX
};
