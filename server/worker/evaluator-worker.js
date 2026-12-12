/**
 * Standalone Background Operational Evaluator Worker (Phase 9)
 * Usage:
 *   node server/worker/evaluator-worker.js --once
 * Do NOT assume Vercel serverless request handlers run this continuously.
 */
const { runMigrations, connect } = require('../db/database');
const notificationService = require('../services/notification.service');

async function runOnce() {
    await runMigrations();
    const db = connect();
    const orgs = await db.all('SELECT id FROM organizations');
    const results = [];
    for (const org of orgs) {
        results.push(await notificationService.runWorkerJob(org.id, `worker-pid-${process.pid}`));
    }
    console.log(JSON.stringify({ executed_at: new Date().toISOString(), organizations: results.length, results }, null, 2));
}

if (require.main === module) {
    runOnce()
        .then(() => process.exit(0))
        .catch(err => {
            console.error('[MyAsset Worker] FATAL:', err.message);
            process.exit(1);
        });
}

module.exports = { runOnce };
