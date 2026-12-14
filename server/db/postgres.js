/**
 * PostgreSQL Database Adapter for MyAsset
 * Designed for Serverless Environments (Vercel Postgres, Neon, Supabase)
 */
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const { resolvePgConnectionString } = require('../config/envIsolation');

function getConnectionString() {
    return resolvePgConnectionString();
}

let pool = null;

function isPostgresConfigured() {
    const conn = getConnectionString();
    return Boolean(conn && (conn.startsWith('postgres://') || conn.startsWith('postgresql://')) && !conn.includes('hostname:5432'));
}

function buildPgSslConfig(connectionString) {
    let hostname = '';
    let sslMode = '';
    try {
        const parsed = new URL(connectionString);
        hostname = (parsed.hostname || '').toLowerCase();
        sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    } catch (_) {
        // Fallback safely: if URL parsing fails, require verified TLS
        return { rejectUnauthorized: true };
    }
    const isProduction = process.env.NODE_ENV === 'production';
    const isLoopback = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
    if (isLoopback) {
        return false;
    }
    if (!isProduction && sslMode === 'disable') {
        return false;
    }
    // Production connections MUST keep strict TLS certificate verification enabled.
    // Self-signed opt-out is restricted strictly to non-production development/test.
    const allowSelfSignedDev = !isProduction && process.env.PG_SSL_REJECT_UNAUTHORIZED === 'false';
    return { rejectUnauthorized: !allowSelfSignedDev };
}

function getPool() {
    const connectionString = getConnectionString();
    if (!isPostgresConfigured()) {
        throw new Error(
            'CRITICAL: PostgreSQL connection string is missing or unconfigured. ' +
            'Please set POSTGRES_URL or DATABASE_URL in your environment or Vercel Project Settings.'
        );
    }

    if (!pool) {
        pool = new Pool({
            connectionString,
            ssl: buildPgSslConfig(connectionString),
            max: 10,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 5000
        });

        pool.on('error', (err) => {
            console.error('Unexpected error on idle PostgreSQL client:', err);
        });
    }

    return pool;
}

async function query(text, params = []) {
    const clientPool = getPool();
    const start = Date.now();
    const res = await clientPool.query(text, params);
    const duration = Date.now() - start;
    if (process.env.NODE_ENV === 'development') {
        console.log('Executed query', { text, duration, rows: res.rowCount });
    }
    return res;
}

async function testConnection() {
    if (!isPostgresConfigured()) {
        return { connected: false, message: 'POSTGRES_URL / DATABASE_URL not set' };
    }
    try {
        const res = await query('SELECT NOW() as current_time, current_database() as db_name');
        return {
            connected: true,
            database: res.rows[0].db_name,
            timestamp: res.rows[0].current_time
        };
    } catch (err) {
        return { connected: false, error: err.message };
    }
}

async function runPgMigrations() {
    if (!isPostgresConfigured()) {
        throw new Error('Cannot run PostgreSQL migrations: connection string not configured');
    }

    const clientPool = getPool();
    const migrationsDir = path.join(__dirname, 'migrations_pg');

    if (!fs.existsSync(migrationsDir)) {
        throw new Error(`Postgres migrations directory not found at: ${migrationsDir}`);
    }

    const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
    const client = await clientPool.connect();
    try {
        await client.query(`
            CREATE TABLE IF NOT EXISTS migrations (
                id SERIAL PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                applied_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            );
        `);

        const appliedRes = await client.query('SELECT name FROM migrations');
        const appliedNames = new Set(appliedRes.rows.map(r => r.name));

        for (const file of files) {
            if (appliedNames.has(file)) {
                continue;
            }
            const schemaPath = path.join(migrationsDir, file);
            const sql = fs.readFileSync(schemaPath, 'utf8');
            console.log(`Applying PostgreSQL migration: ${file}`);
            await client.query('BEGIN');
            try {
                await client.query(sql);
                await client.query(
                    'INSERT INTO migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
                    [file]
                );
                await client.query('COMMIT');
            } catch (migErr) {
                await client.query('ROLLBACK');
                throw migErr;
            }
        }
        console.log('✅ PostgreSQL migrations verified');
    } catch (err) {
        console.error('❌ PostgreSQL migration failed:', err);
        throw err;
    } finally {
        client.release();
    }
}

module.exports = {
    isPostgresConfigured,
    buildPgSslConfig,
    getPool,
    query,
    testConnection,
    runPgMigrations
};
