/**
 * Centralized Authentication Configuration
 * Enforces strict secret validation with zero hardcoded fallbacks.
 */
const { resolveCookieSecretRaw, isV2IsolatedStaging } = require('./envIsolation');

const INSECURE_PLACEHOLDERS = new Set([
    'fallback_secret',
    'change_this_to_a_secure_random_secret_in_production',
    'change_me_to_high_entropy_random_secret',
    'secret',
    'dev_secret',
    'myasset_secret'
]);

function getJwtSecret() {
    const secret = resolveCookieSecretRaw();
    const isProdOrStaging = process.env.NODE_ENV === 'production' || isV2IsolatedStaging();

    if (!secret || typeof secret !== 'string' || !secret.trim()) {
        throw new Error(
            'FATAL: COOKIE_SECRET environment variable is required. Refusing to start with an insecure fallback secret.'
        );
    }

    const trimmed = secret.trim();
    if (isProdOrStaging) {
        if (INSECURE_PLACEHOLDERS.has(trimmed.toLowerCase())) {
            throw new Error('FATAL: COOKIE_SECRET is set to an insecure placeholder value in production/staging.');
        }
        if (trimmed.length < 32) {
            throw new Error('FATAL: COOKIE_SECRET must be at least 32 characters in production/staging.');
        }
    }

    return trimmed;
}

function validateAuthConfig() {
    return getJwtSecret();
}

module.exports = {
    getJwtSecret,
    validateAuthConfig,
    JWT_EXPIRES_IN: '8h',
    MIN_PASSWORD_LENGTH: 12
};
