/**
 * Centralized CORS & Origin Validation Configuration
 */
function getAllowedOrigins() {
    const raw = process.env.ALLOWED_ORIGIN || '';
    const configured = raw
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

    if (process.env.VERCEL_URL) {
        configured.push(`https://${process.env.VERCEL_URL}`);
    }
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
        configured.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
    }

    if (process.env.NODE_ENV !== 'production') {
        const port = process.env.PORT || 3000;
        configured.push(`http://localhost:${port}`, `http://127.0.0.1:${port}`);
    }

    return new Set(configured);
}

function isOriginAllowed(origin, req) {
    if (!origin) return true; // Same-origin or non-browser client without Origin header

    const allowed = getAllowedOrigins();
    if (allowed.has(origin)) {
        return true;
    }

    // Allow same-origin requests where Origin host matches the request Host header
    if (req && req.headers && req.headers.host) {
        try {
            const parsed = new URL(origin);
            if (parsed.host === req.headers.host) {
                return true;
            }
        } catch (_) {
            return false;
        }
    }

    return false;
}

module.exports = {
    getAllowedOrigins,
    isOriginAllowed
};
