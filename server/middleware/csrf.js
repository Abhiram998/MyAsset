/**
 * CSRF Protection Middleware (Double-Submit Cookie + Origin Validation)
 */
const crypto = require('crypto');
const { isOriginAllowed } = require('../config/cors.config');

const CSRF_COOKIE_NAME = 'csrf_token';
const CSRF_HEADER_NAME = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const EXEMPT_UNAUTH_PATHS = new Set(['/auth/login', '/auth/register']);

function generateCsrfToken() {
    return crypto.randomBytes(32).toString('hex');
}

function setCsrfCookie(res, token) {
    res.cookie(CSRF_COOKIE_NAME, token, {
        httpOnly: false, // Readable by same-origin client JS to echo in X-CSRF-Token header
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/',
        maxAge: 8 * 60 * 60 * 1000
    });
}

function issueCsrfToken(req, res) {
    const existing = req.cookies && req.cookies[CSRF_COOKIE_NAME];
    const token = (typeof existing === 'string' && /^[a-f0-9]{64}$/i.test(existing))
        ? existing
        : generateCsrfToken();
    setCsrfCookie(res, token);
    return token;
}

function rotateCsrfToken(res) {
    const token = generateCsrfToken();
    setCsrfCookie(res, token);
    return token;
}

function clearCsrfCookie(res) {
    res.clearCookie(CSRF_COOKIE_NAME, {
        httpOnly: false,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/'
    });
}

function timingSafeMatch(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length === 0 || a.length !== b.length) {
        return false;
    }
    try {
        return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
    } catch (_) {
        return false;
    }
}

function csrfProtection(req, res, next) {
    if (SAFE_METHODS.has(req.method)) {
        if (req.cookies && req.cookies.token && !req.cookies[CSRF_COOKIE_NAME]) {
            issueCsrfToken(req, res);
        }
        return next();
    }

    // Validate Origin / Referer on all state-changing requests when present
    const origin = req.headers.origin;
    if (origin && !isOriginAllowed(origin, req)) {
        return res.status(403).json({ error: 'Forbidden: Cross-origin request rejected' });
    }
    if (!origin && req.headers.referer) {
        try {
            const refOrigin = new URL(req.headers.referer).origin;
            if (!isOriginAllowed(refOrigin, req)) {
                return res.status(403).json({ error: 'Forbidden: Cross-origin referer rejected' });
            }
        } catch (_) {
            return res.status(403).json({ error: 'Forbidden: Invalid referer header' });
        }
    }

    // Login & registration do not require a prior authenticated session cookie
    if (EXEMPT_UNAUTH_PATHS.has(req.path)) {
        return next();
    }

    // Enforce double-submit CSRF token for cookie-authenticated mutations
    if (req.cookies && req.cookies.token) {
        const cookieToken = req.cookies[CSRF_COOKIE_NAME];
        const headerToken = req.headers[CSRF_HEADER_NAME];
        if (!timingSafeMatch(cookieToken, headerToken)) {
            return res.status(403).json({ error: 'Invalid or missing CSRF token' });
        }
    }

    return next();
}

module.exports = {
    CSRF_COOKIE_NAME,
    CSRF_HEADER_NAME,
    issueCsrfToken,
    rotateCsrfToken,
    clearCsrfCookie,
    csrfProtection
};
