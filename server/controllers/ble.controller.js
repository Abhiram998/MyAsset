const bleService = require('../services/ble.service');

class BleController {
    async listGateways(req, res) {
        try { res.json(await bleService.listGateways(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load gateways' }); }
    }
    async enrollGateway(req, res) {
        try { res.status(201).json(await bleService.enrollGateway(req.user, req.body || {})); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to enroll gateway' }); }
    }
    async rotateCredential(req, res) {
        try { res.json(await bleService.rotateCredential(req.user, req.params.id)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to rotate credential' }); }
    }
    async revokeGateway(req, res) {
        try { res.json(await bleService.revokeGateway(req.user, req.params.id, req.body?.reason)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to revoke gateway' }); }
    }
    async listTags(req, res) {
        try { res.json(await bleService.listTags(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load BLE tags' }); }
    }
    async registerTag(req, res) {
        try { res.status(201).json(await bleService.registerTag(req.user, req.body || {})); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to register BLE tag' }); }
    }
    async deactivateTag(req, res) {
        try { res.json(await bleService.deactivateTag(req.user, req.params.id)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to deactivate BLE tag' }); }
    }
    async listExceptions(req, res) {
        try { res.json(await bleService.listExceptions(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load BLE exceptions' }); }
    }
    async resolveException(req, res) {
        try { res.json(await bleService.resolveException(req.user, req.params.id, req.body || {})); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to resolve exception' }); }
    }
    async ingestHeartbeat(req, res) {
        try {
            const gw = await bleService.authenticateGatewayToken(req.headers.authorization);
            res.json(await bleService.ingestHeartbeat(gw, req.body || {}));
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Heartbeat ingestion failed' });
        }
    }
    async ingestObservations(req, res) {
        try {
            const gw = await bleService.authenticateGatewayToken(req.headers.authorization);
            res.json(await bleService.ingestObservations(gw, req.body?.observations));
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Observation ingestion failed' });
        }
    }
    async getSimulatorStatus(req, res) {
        try { res.json(bleService.getSimulatorStatus(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load simulator status' }); }
    }
    async simulateObservation(req, res) {
        try { res.json(await bleService.simulateObservation(req.user, req.body || {})); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Simulated observation failed' }); }
    }
}

module.exports = new BleController();
