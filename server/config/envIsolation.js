/**
 * Shared fail-closed V2 Staging Environment Isolation Policy.
 *
 * Ensures any Vercel Preview deployment or explicit MYASSET_V2_STAGING=true
 * environment MUST use dedicated V2-only secrets (MYASSET_V2_POSTGRES_URL and
 * MYASSET_V2_COOKIE_SECRET) and NEVER falls back to legacy shared V1 variables
 * (POSTGRES_URL, DATABASE_URL, COOKIE_SECRET).
 */
function isV2IsolatedStaging() {
    const rawFlag = process.env.MYASSET_V2_STAGING;
    if (rawFlag !== undefined && rawFlag !== '' && rawFlag !== 'true' && rawFlag !== 'false') {
        throw new Error('FATAL: Invalid MYASSET_V2_STAGING value; expected "true" or "false".');
    }
    if (rawFlag === 'true') return true;
    if (process.env.VERCEL_ENV === 'preview') return true;
    if (process.env.VERCEL_GIT_COMMIT_REF === 'v2-dev') return true;
    return false;
}

function resolvePgConnectionString() {
    if (isV2IsolatedStaging()) {
        const v2Url = process.env.MYASSET_V2_POSTGRES_URL;
        if (!v2Url || (!v2Url.startsWith('postgres://') && !v2Url.startsWith('postgresql://'))) {
            throw new Error(
                'FATAL: V2 staging isolation requires MYASSET_V2_POSTGRES_URL. ' +
                'Fallback to legacy POSTGRES_URL or DATABASE_URL is forbidden.'
            );
        }
        return v2Url;
    }
    return process.env.MYASSET_V2_POSTGRES_URL || process.env.POSTGRES_URL || process.env.DATABASE_URL || '';
}

function resolveCookieSecretRaw() {
    if (isV2IsolatedStaging()) {
        const v2Secret = process.env.MYASSET_V2_COOKIE_SECRET;
        if (!v2Secret || typeof v2Secret !== 'string' || !v2Secret.trim()) {
            throw new Error(
                'FATAL: V2 staging isolation requires MYASSET_V2_COOKIE_SECRET. ' +
                'Fallback to legacy COOKIE_SECRET is forbidden.'
            );
        }
        return v2Secret;
    }
    return process.env.MYASSET_V2_COOKIE_SECRET || process.env.COOKIE_SECRET || '';
}

function isPublicRegistrationDisabled() {
    return process.env.MYASSET_DISABLE_PUBLIC_REGISTRATION === 'true';
}

function isStagingDemoSimulatorEnabled() {
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL === 'myasset.vercel.app' && process.env.VERCEL_ENV === 'production') {
        return false;
    }
    if (process.env.NODE_ENV === 'test' && process.env.MYASSET_ALLOW_STAGING_SIMULATOR === 'true' && process.env.VERCEL_ENV !== 'production') {
        return true;
    }
    if (process.env.VERCEL_ENV === 'production') {
        const hasV2Pg = Boolean(
            process.env.MYASSET_V2_POSTGRES_URL &&
            (process.env.MYASSET_V2_POSTGRES_URL.startsWith('postgres://') || process.env.MYASSET_V2_POSTGRES_URL.startsWith('postgresql://'))
        );
        const hasV2Cookie = Boolean(process.env.MYASSET_V2_COOKIE_SECRET && process.env.MYASSET_V2_COOKIE_SECRET.trim());
        return (
            process.env.MYASSET_V2_STAGING === 'true' &&
            process.env.MYASSET_V2_DEMO_MODE === 'true' &&
            hasV2Pg &&
            hasV2Cookie
        );
    }
    return isV2IsolatedStaging();
}

module.exports = {
    isV2IsolatedStaging,
    isPublicRegistrationDisabled,
    isStagingDemoSimulatorEnabled,
    resolvePgConnectionString,
    resolveCookieSecretRaw
};
