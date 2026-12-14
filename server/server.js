const express = require('express');
const path = require('path');
const dotenv = require('dotenv');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { isOriginAllowed } = require('./config/cors.config');
const { csrfProtection } = require('./middleware/csrf');

dotenv.config({ path: path.join(__dirname, '../.env') });

const { validateAuthConfig } = require('./config/auth.config');
try {
    validateAuthConfig();
} catch (authErr) {
    console.error(`[MyAsset] FATAL AUTH CONFIGURATION ERROR: ${authErr.message}`);
    throw authErr;
}

const crypto = require('crypto');
const { getDatabaseMode, runMigrations, testConnection } = require('./db/database');
// Enforce fail-fast check: fail clearly at startup in production if PostgreSQL config is missing
try {
    const activeDbMode = getDatabaseMode();
    console.log(`[MyAsset] Database mode initialized: ${activeDbMode.toUpperCase()}`);
} catch (dbErr) {
    console.error(`[MyAsset] FATAL STARTUP CONFIGURATION ERROR: ${dbErr.message}`);
    if (process.env.NODE_ENV === 'production') {
        throw dbErr;
    }
}

// Global database migration readiness tracker (safe for serverless cold-starts & dev)
let migrationInitPromise = null;
function ensureDatabaseReady() {
    if (!migrationInitPromise) {
        migrationInitPromise = (async () => {
            const mode = getDatabaseMode();
            console.log(`[MyAsset] Ensuring database schema migrations are applied for mode: ${mode.toUpperCase()}...`);
            await runMigrations();
            console.log(`[MyAsset] Database schema is ready and verified for mode: ${mode.toUpperCase()}`);
        })().catch(err => {
            console.error(`[MyAsset] Error initializing database schema: ${err.message}`);
            migrationInitPromise = null; // allow retry on next request
            throw err;
        });
    }
    return migrationInitPromise;
}

const app = express();
const PORT = process.env.PORT || 3000;

// Basic middleware + safe request correlation ID
app.use((req, res, next) => {
    const incoming = req.headers['x-request-id'];
    const reqId = (typeof incoming === 'string' && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming))
        ? incoming
        : crypto.randomUUID();
    req.requestId = reqId;
    res.setHeader('X-Request-Id', reqId);
    next();
});
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Handle malformed JSON request bodies cleanly without leaking parser internals
app.use((err, req, res, next) => {
    if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
        return res.status(400).json({ error: 'Invalid JSON request body' });
    }
    return next(err);
});

// HTTPS enforcement for production / Vercel environments (trust 1 edge proxy hop)
if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    app.set('trust proxy', 1);
    app.use((req, res, next) => {
        if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
            return next();
        }
        res.redirect(301, `https://${req.headers.host}${req.url}`);
    });
}

// Security middleware: Enhanced Helmet configuration with Content Security Policy
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            scriptSrcAttr: ["'none'"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "data:", "blob:"],
            connectSrc: ["'self'"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            frameAncestors: ["'self'"]
        }
    },
    crossOriginEmbedderPolicy: false
}));
app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !isOriginAllowed(origin, req)) {
        return res.status(403).json({ error: 'CORS origin not allowed' });
    }
    return cors({
        origin: (reqOrigin, callback) => {
            if (isOriginAllowed(reqOrigin, req)) {
                return callback(null, true);
            }
            const err = new Error('CORS origin not allowed');
            err.status = 403;
            return callback(err);
        },
        credentials: true
    })(req, res, next);
});

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1000 // generous limit for development/testing
});
app.use('/api/', limiter);

// Serve static files from the client directory
app.use(express.static(path.join(__dirname, '../client')));

// Liveness probe (fast, no DB dependency)
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Readiness probe (verifies database connectivity without exposing internal details)
app.get('/api/ready', async (req, res) => {
    try {
        const dbStatus = await testConnection();
        const storageProvider = process.env.EVIDENCE_STORAGE_PROVIDER
            || (process.env.NODE_ENV === 'production' ? 'LIVE_STORAGE_NOT_CONFIGURED' : 'LOCAL');
        if (!dbStatus || !dbStatus.connected) {
            return res.status(503).json({
                status: 'not_ready',
                db: 'unavailable',
                timestamp: new Date().toISOString()
            });
        }
        return res.status(200).json({
            status: 'ready',
            db: 'connected',
            evidence_storage: storageProvider.toUpperCase(),
            timestamp: new Date().toISOString()
        });
    } catch (_) {
        return res.status(503).json({
            status: 'not_ready',
            db: 'unavailable',
            timestamp: new Date().toISOString()
        });
    }
});

// OpenAPI 3.0 specification contract
app.get('/api/docs', (req, res) => {
    res.sendFile(path.join(__dirname, '../docs/openapi.json'));
});

// Setup specific routes
const authRoutes = require('./routes/auth.routes');
const userRoutes = require('./routes/user.routes');
const assetRoutes = require('./routes/asset.routes');
const assignmentRoutes = require('./routes/assignment.routes');
const locationRoutes = require('./routes/location.routes');
const zoneRoutes = require('./routes/zone.routes');
const employeeRoutes = require('./routes/employee.routes');
const taskRoutes = require('./routes/task.routes');
const maintenanceRoutes = require('./routes/maintenance.routes');
const activityRoutes = require('./routes/activity.routes');
const alertRoutes = require('./routes/alert.routes');
const reportRoutes = require('./routes/report.routes');
const gpsRoutes = require('./routes/gps.routes');
const settingsRoutes = require('./routes/settings.routes');
const rfidRoutes = require('./routes/rfid.routes');
const auditRoutes = require('./routes/audit.routes');
const configRoutes = require('./routes/config.routes');
const responsibilityRoutes = require('./routes/responsibility.routes');
const delegationRoutes = require('./routes/delegation.routes');
const categoryRoutes = require('./routes/category.routes');
const reservationRoutes = require('./routes/reservation.routes');
const teamRoutes = require('./routes/team.routes');
const scheduleRoutes = require('./routes/schedule.routes');
const attendanceRoutes = require('./routes/attendance.routes');
const workOrderRoutes = require('./routes/workOrder.routes');

// Ensure database migrations are run before handling API requests
app.use('/api/v1', async (req, res, next) => {
    try {
        await ensureDatabaseReady();
        next();
    } catch (err) {
        console.error('[MyAsset] Database initialization error on request:', err.message);
        const isDev = process.env.NODE_ENV !== 'production';
        return res.status(500).json({
            error: 'Service temporarily unavailable',
            ...(isDev ? { details: err.message } : {})
        });
    }
});

// Enforce Origin & double-submit CSRF token protection on cookie-authenticated mutations
app.use('/api/v1', csrfProtection);

app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/assets', assetRoutes);
app.use('/api/v1/assignments', assignmentRoutes);
app.use('/api/v1/locations', locationRoutes);
app.use('/api/v1/zones', zoneRoutes);
app.use('/api/v1/employees', employeeRoutes);
app.use('/api/v1/tasks', taskRoutes);
app.use('/api/v1/maintenance', maintenanceRoutes);
app.use('/api/v1/activity', activityRoutes);
app.use('/api/v1/gps', gpsRoutes);
app.use('/api/v1/alerts', alertRoutes);
app.use('/api/v1/reports', reportRoutes);
app.use('/api/v1/settings', settingsRoutes);
app.use('/api/v1/rfid', rfidRoutes);
app.use('/api/v1/audit', auditRoutes);
app.use('/api/v1/config', configRoutes);
app.use('/api/v1/responsibilities', responsibilityRoutes);
app.use('/api/v1/delegations', delegationRoutes);
app.use('/api/v1/categories', categoryRoutes);
app.use('/api/v1/reservations', reservationRoutes);
app.use('/api/v1/teams', teamRoutes);
app.use('/api/v1/schedules', scheduleRoutes);
app.use('/api/v1/attendance', attendanceRoutes);
app.use('/api/v1/work-orders', workOrderRoutes);
app.use('/api/v1/transfers', require('./routes/transfer.routes'));
app.use('/api/v1/monitoring', require('./routes/monitoring.routes'));
app.use('/api/v1/ble', require('./routes/ble.routes'));
app.use('/api/v1/notifications', require('./routes/notification.routes'));

// Root redirect
app.get('/', (req, res) => {
    res.redirect('/pages/overview.html');
});

// For all other requests, send the 404 response
app.use((req, res) => {
    res.status(404).json({ error: 'Not Found' });
});

// Global Error Handler
app.use((err, req, res, next) => {
    console.error('GLOBAL ERROR:', err.message || err);
    const status = err.status || 500;
    const isDev = process.env.NODE_ENV !== 'production';
    if (status >= 500) {
        return res.status(status).json({
            error: 'Internal Server Error',
            ...(isDev ? { details: err.message } : {})
        });
    }
    return res.status(status).json({
        error: err.message || 'Request failed'
    });
});

if (require.main === module) {
    ensureDatabaseReady().then(() => {
        app.listen(PORT, () => {
            console.log(`Server running on http://localhost:${PORT}`);
        });
    }).catch(err => {
        console.error('Failed to initialize database on server startup:', err);
        process.exit(1);
    });
}

module.exports = app;
